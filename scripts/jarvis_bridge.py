#!/usr/bin/env python3
"""
Jarvis Live Voice — Main PC Orca Bridge (Phase 1 MVP · v1.1)

Pure Python 3 stdlib only (zero extra pip packages).
- Outbound HTTPS long-poll to /api/jarvis/bridge/poll (zero inbound ports / port-forwarding).
- Periodic heartbeat with live TslGame.exe detection (PUBG Sound-Play Protection).
- Local Digest Queue buffering non-urgent pushes while PUBG/DND active,
  auto-flushing max 3-line / ~10s Korean digest when TslGame.exe exits or on explicit request.
- Safe list-arg subprocess.run wrappers for `orca` CLI (NEVER shell=True).
- Redline 4-category double-confirmation guard (결제·삭제·운영 DB 쓰기·최초 대외 공지).

CLI modes:
  python scripts/jarvis_bridge.py --self-test
  python scripts/jarvis_bridge.py --dry-run --url https://...
  python scripts/jarvis_bridge.py --url https://...   (reads JARVIS_BRIDGE_SECRET from env)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

BRIDGE_VERSION = "1.1.0"
DEFAULT_POLL_WAIT_MS = 20000
DEFAULT_HEARTBEAT_INTERVAL_SEC = 15.0
MAX_DIGEST_ITEMS = 50

REDLINE_PATTERNS = [
    re.compile(r"결제|송금|환불|입금|출금|정산|청구|카드\s*취소|계좌\s*이체", re.IGNORECASE),
    re.compile(r"삭제|제거|폐기|초기화|드랍|\bdrop\s+table\b|\bdelete\b|\btruncate\b", re.IGNORECASE),
    re.compile(
        r"운영\s*db|프로덕션\s*db|\bprod(?:uction)?\s*db\b|\bddl\b|마이그레이션|스키마\s*변경|운영\s*데이터\s*쓰기",
        re.IGNORECASE,
    ),
    re.compile(
        r"최초\s*대외\s*공지|전체\s*공지|대외\s*공지|공식\s*공지|대외\s*발표|유튜브\s*공개|인스타\s*게시|전체\s*발송",
        re.IGNORECASE,
    ),
]


def strip_tech_jargon(text: str) -> str:
    s = str(text or "")
    s = re.sub(r"\b(?:PR|pr)\s*#\d+\b", "작업 건", s)
    s = re.sub(r"\b[0-9a-fA-F]{7,40}\b", "", s)
    s = re.sub(r"-?\d+(?:\.\d+)?\s*LUFS\b", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[A-Za-z]:\\[^\s,)]+", "", s)
    s = re.sub(r"(?:/[A-Za-z0-9._-]+){2,}", "", s)
    s = re.sub(r"\s{2,}", " ", s).strip()
    return s


def mask_sensitive_text(text: str) -> str:
    s = strip_tech_jargon(text)
    s = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "메일 주소", s)
    s = re.sub(r"\b01[016789][-\s]?\d{3,4}[-\s]?\d{4}\b", "연락처", s)
    s = re.sub(r"\b0\d{1,2}-\d{3,4}-\d{4}\b", "연락처", s)
    s = re.sub(r"\b\d{3,4}-\d{2,6}-\d{2,6}(?:-\d{1,3})?\b", "지정 계좌", s)
    s = re.sub(r"\b\d{10,14}\b", "지정 계좌", s)
    s = re.sub(r"(?:₩|￦|\$)\s?\d[\d,]*(?:\.\d+)?", "해당 금액", s)
    s = re.sub(r"\d[\d,]*(?:\.\d+)?\s*(?:만\s*원|억\s*원|천\s*원|원|KRW|USD)", "해당 금액", s, flags=re.IGNORECASE)
    s = re.sub(r"(?:실명|성함|입금자|예금주|이름)\s*[:：]?\s*[가-힣]{2,4}", "담당 인원", s)
    s = re.sub(r"[가-힣]{2,4}\s?(?:님|씨|수강생|트레이너|대표)", "해당 인원", s)
    s = re.sub(r"\s{2,}", " ", s).strip()
    return s


def concise_korean(text: str, stealth: bool = False, max_chars: int = 150) -> str:
    cleaned = mask_sensitive_text(text) if stealth else strip_tech_jargon(text)
    limit = min(max_chars, 110) if stealth else max_chars
    if not cleaned:
        return "요청한 건 정상 처리됐어." if stealth else "확인했어."
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+|\n+", cleaned) if p.strip()]
    picked = " ".join(parts[:2])
    if len(picked) <= limit:
        return picked
    return picked[: max(10, limit - 1)].rstrip() + "…"


def is_redline_action(text: str) -> bool:
    s = str(text or "").strip()
    if not s:
        return False
    return any(p.search(s) for p in REDLINE_PATTERNS)


def validate_base_url(base_url: str) -> str:
    url = str(base_url or "").strip().rstrip("/")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme == "https" and parsed.netloc:
        return url
    if parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost"):
        return url
    raise ValueError("Bridge URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)")


def default_subprocess_runner(cmd: Sequence[str], timeout: float = 20.0) -> Tuple[int, str, str]:
    proc = subprocess.run(
        list(cmd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        shell=False,
    )
    return proc.returncode, proc.stdout or "", proc.stderr or ""


def detect_pubg_active(
    runner: Optional[Callable[[Sequence[str], float], Tuple[int, str, str]]] = None,
    platform_name: Optional[str] = None,
) -> bool:
    plat = platform_name if platform_name is not None else os.name
    if plat != "nt":
        return False
    run_fn = runner or default_subprocess_runner
    try:
        rc, out, _ = run_fn(
            ["tasklist", "/FI", "IMAGENAME eq TslGame.exe", "/FO", "CSV", "/NH"],
            5.0,
        )
        if rc != 0:
            return False
        return "tslgame.exe" in out.lower()
    except Exception:
        return False


class DigestQueue:
    """Bounded local queue buffering non-urgent completion notifications while PUBG/DND is active."""

    def __init__(self, max_size: int = MAX_DIGEST_ITEMS) -> None:
        self.max_size = max(1, int(max_size))
        self._items: List[Dict[str, Any]] = []

    def __len__(self) -> int:
        return len(self._items)

    def push(
        self,
        summary: str,
        *,
        urgent: bool = False,
        pubg_active: bool = False,
        dnd_active: bool = False,
        category: str = "completion",
    ) -> Dict[str, Any]:
        clean = str(summary or "").strip()
        if not clean:
            return {"buffered": False, "count": len(self._items), "summary": ""}
        if (pubg_active or dnd_active) and not urgent:
            if len(self._items) >= self.max_size:
                self._items.pop(0)
            self._items.append(
                {
                    "summary": clean,
                    "category": category,
                    "ts": time.time(),
                }
            )
            return {
                "buffered": True,
                "reason": "pubg_active" if pubg_active else "dnd_active",
                "count": len(self._items),
                "summary": clean,
            }
        return {"buffered": False, "count": len(self._items), "summary": clean}

    def flush_briefing(self, *, stealth: bool = False, max_lines: int = 3) -> Dict[str, Any]:
        if not self._items:
            return {"count": 0, "items": [], "summary": "밀린 알림 없어. 지금은 조용해."}
        popped = list(self._items)
        self._items.clear()
        capped = popped[-max_lines:]
        lines = []
        for idx, item in enumerate(capped, start=1):
            piece = concise_korean(item["summary"], stealth=stealth, max_chars=44 if stealth else 58)
            lines.append(f"{idx}번 {piece}")
        extra = f" 외 {len(popped) - max_lines}건" if len(popped) > max_lines else ""
        summary = f"밀린 알림 {len(popped)}건 정리할게. " + " / ".join(lines) + extra
        return {"count": len(popped), "items": popped, "summary": summary}


def _parse_json_or_none(raw: str) -> Any:
    try:
        return json.loads(raw)
    except Exception:
        return None


def _extract_item_list(raw: str) -> List[Dict[str, Any]]:
    parsed = _parse_json_or_none(raw)
    if isinstance(parsed, list):
        return [x for x in parsed if isinstance(x, dict)]
    if isinstance(parsed, dict):
        for key in ("items", "rows", "data"):
            val = parsed.get(key)
            if isinstance(val, list):
                return [x for x in val if isinstance(x, dict)]
    items: List[Dict[str, Any]] = []
    for line in (raw or "").splitlines():
        m = re.match(r"^\s*#?(\d+)\s+\[?([A-Za-z _-]+)\]?\s+(.+)$", line.strip())
        if m:
            items.append(
                {
                    "number": int(m.group(1)),
                    "status": m.group(2).strip().lower().replace(" ", "-"),
                    "title": m.group(3).strip(),
                }
            )
    return items


def _extract_item_version(raw: str) -> Tuple[Optional[int], str]:
    parsed = _parse_json_or_none(raw)
    if isinstance(parsed, dict):
        item = parsed.get("item") if isinstance(parsed.get("item"), dict) else parsed
        ver = item.get("version") or item.get("Version")
        title = str(item.get("title") or "") + " " + str(item.get("description") or "")
        if isinstance(ver, int):
            return ver, title.strip()
        if isinstance(ver, str) and ver.isdigit():
            return int(ver), title.strip()
    m = re.search(r"\bVersion\s*:\s*(\d+)\b", raw or "", re.IGNORECASE)
    if m:
        return int(m.group(1)), raw or ""
    return None, raw or ""


class OrcaExecutor:
    """Executes the 4 Orca tools cleanly using list-arg subprocess.run (zero shell=True)."""

    def __init__(
        self,
        *,
        orca_bin: str = "orca",
        dry_run: bool = False,
        runner: Optional[Callable[[Sequence[str], float], Tuple[int, str, str]]] = None,
        digest_queue: Optional[DigestQueue] = None,
    ) -> None:
        self.orca_bin = orca_bin
        self.dry_run = bool(dry_run)
        self.runner = runner or default_subprocess_runner
        self.digest_queue = digest_queue if digest_queue is not None else DigestQueue()
        self.dry_run_log: List[List[str]] = []

    def _run_orca(self, args: Sequence[str], *, mutate: bool = False) -> Tuple[int, str, str]:
        cmd = [self.orca_bin, *args]
        if mutate and self.dry_run:
            self.dry_run_log.append(cmd)
            return 0, json.dumps({"dry_run": True, "cmd": cmd}, ensure_ascii=False), ""
        return self.runner(cmd, 20.0)

    def dispatch_to_orca(self, order: str, stealth: bool = False) -> Dict[str, Any]:
        clean_order = str(order or "").strip()[:1200]
        if not clean_order:
            return {"ok": False, "summary": "지시 내용이 비어 있어."}
        rc, out, err = self._run_orca(
            [
                "orchestration",
                "send",
                "--to",
                "bot:chongmu",
                "--type",
                "handoff",
                "--subject",
                "자비스 음성 지시",
                "--body",
                clean_order,
            ],
            mutate=True,
        )
        if rc != 0:
            return {
                "ok": False,
                "summary": "총무에게 전달하다가 잠깐 막혔어. 다시 한번 말해 줘.",
                "data": {"stderr": err[:200]},
            }
        return {
            "ok": True,
            "summary": "총무에게 작업 넘겼어. 끝나면 바로 알려줄게.",
            "data": {"dry_run": self.dry_run, "stdout": out[:200]},
        }

    def get_needs_you_summary(self, stealth: bool = False) -> Dict[str, Any]:
        rc, out, _ = self._run_orca(
            ["bot", "item", "list", "--status", "needs-you", "--json"],
            mutate=False,
        )
        if rc != 0:
            return {"ok": False, "summary": "확인 필요 목록을 불러오지 못했어.", "data": {"items": []}}

        raw_items = _extract_item_list(out)
        needs_items = []
        for it in raw_items:
            status = str(it.get("status") or "needs-you").lower().replace("_", "-").replace(" ", "-")
            if status not in ("needs-you", "needsyou", ""):
                continue
            num = it.get("number") or it.get("id")
            if not isinstance(num, int):
                try:
                    num = int(str(num).lstrip("#"))
                except Exception:
                    continue
            raw_title = str(it.get("title") or f"{num}번 항목")
            redline = is_redline_action(raw_title + " " + str(it.get("description") or ""))
            clean_title = concise_korean(raw_title, stealth=stealth, max_chars=48 if stealth else 64)
            recommended = str(it.get("recommended_option") or it.get("recommendedOption") or "권장안 승인")
            needs_items.append(
                {
                    "item_number": num,
                    "title": clean_title,
                    "recommended_option": recommended,
                    "redline": redline,
                }
            )

        if not needs_items:
            return {
                "ok": True,
                "summary": "지금 오너가 확인할 항목 없어. 다 알아서 돌아가는 중이야.",
                "data": {"count": 0, "items": []},
            }

        top = needs_items[:2]
        brief = ", ".join(f"{x['item_number']}번 {x['title']}" for x in top)
        more = f" 외 {len(needs_items) - len(top)}건" if len(needs_items) > len(top) else ""
        summary = f"확인 필요한 거 {len(needs_items)}건 있어. {brief}{more}."
        return {
            "ok": True,
            "summary": concise_korean(summary, stealth=stealth),
            "data": {"count": len(needs_items), "items": needs_items},
        }

    def approve_needs_you(
        self,
        item_number: Any,
        answer: str,
        confirmed: bool = False,
        source: str = "voice",
        stealth: bool = False,
    ) -> Dict[str, Any]:
        if isinstance(item_number, bool):
            return {"ok": False, "summary": "항목 번호가 올바르지 않아."}
        try:
            num = int(item_number)
        except Exception:
            return {"ok": False, "summary": "항목 번호가 올바르지 않아."}
        if num <= 0:
            return {"ok": False, "summary": "항목 번호가 올바르지 않아."}

        clean_answer = str(answer or "").strip()[:800]
        if not clean_answer:
            return {"ok": False, "summary": "승인 답변 내용이 비어 있어."}

        rc_show, out_show, _ = self._run_orca(
            ["bot", "item", "show", str(num), "--json"],
            mutate=False,
        )
        if rc_show != 0:
            return {"ok": False, "summary": f"{num}번 항목 정보를 찾지 못했어."}

        version, item_text = _extract_item_version(out_show)
        if version is None:
            return {"ok": False, "summary": f"{num}번 항목 버전을 확인하지 못했어."}

        redline = is_redline_action(f"{item_text} {clean_answer}")
        src = str(source or "voice").strip().lower()
        if redline and (not confirmed or src == "earphone_tap"):
            return {
                "ok": False,
                "needs_confirmation": True,
                "redline": True,
                "item_number": num,
                "confirm_prompt": f"{num}번 건은 중요 작업이라 말로 확답 필요해. 진행할까?",
                "summary": f"{num}번 건은 중요 작업이라 말로 확답 필요해. 진행할까?",
            }
        if not confirmed:
            return {
                "ok": False,
                "needs_confirmation": True,
                "redline": False,
                "item_number": num,
                "confirm_prompt": f"{num}번 건 반영할게. 진행할까?",
                "summary": f"{num}번 건 반영할게. 진행할까?",
            }

        rc_set, out_set, err_set = self._run_orca(
            [
                "bot",
                "item",
                "set",
                str(num),
                "--expected-version",
                str(version),
                "--status",
                "in-progress",
                "--comment",
                clean_answer,
            ],
            mutate=True,
        )
        if rc_set != 0:
            return {
                "ok": False,
                "summary": f"{num}번 항목 반영하다가 충돌이 났어. 다시 확인해 볼게.",
                "data": {"stderr": err_set[:200]},
            }

        msg = f"{num}번 건 정상 반영했어." if stealth else f"{num}번 항목 승인 반영했어. 바로 진행시킬게."
        return {
            "ok": True,
            "summary": msg,
            "data": {"item_number": num, "expected_version": version, "dry_run": self.dry_run, "stdout": out_set[:200]},
        }

    def get_active_status(self, stealth: bool = False, flush_digest: bool = True) -> Dict[str, Any]:
        rc, out, _ = self._run_orca(["bot", "item", "list", "--json"], mutate=False)
        items = _extract_item_list(out) if rc == 0 else []
        in_prog = 0
        waiting = 0
        needs = 0
        for it in items:
            st = str(it.get("status") or "").lower().replace("_", "-").replace(" ", "-")
            if st == "in-progress":
                in_prog += 1
            elif st == "waiting":
                waiting += 1
            elif st == "needs-you":
                needs += 1

        base_line = f"진행 중 {in_prog}건, 대기 {waiting}건, 확인 필요 {needs}건이야."
        flushed = (
            self.digest_queue.flush_briefing(stealth=stealth, max_lines=3)
            if flush_digest and len(self.digest_queue) > 0
            else None
        )
        if flushed and flushed["count"] > 0:
            summary = f"{base_line} {flushed['summary']}"
        else:
            summary = base_line

        return {
            "ok": True,
            "summary": concise_korean(summary, stealth=stealth, max_chars=210),
            "data": {
                "in_progress": in_prog,
                "waiting": waiting,
                "needs_you": needs,
                "flushed_digest": flushed,
            },
        }

    def execute_command(self, cmd: Dict[str, Any]) -> Dict[str, Any]:
        tool = str(cmd.get("tool") or "").strip()
        args = cmd.get("args") if isinstance(cmd.get("args"), dict) else {}
        stealth = bool(args.get("stealth", False))
        if tool == "dispatch_to_orca":
            return self.dispatch_to_orca(str(args.get("order") or ""), stealth=stealth)
        if tool == "get_needs_you_summary":
            return self.get_needs_you_summary(stealth=stealth)
        if tool == "approve_needs_you":
            return self.approve_needs_you(
                args.get("item_number"),
                str(args.get("answer") or ""),
                confirmed=bool(args.get("confirmed", False)),
                source=str(args.get("source") or "voice"),
                stealth=stealth,
            )
        if tool == "get_active_status":
            return self.get_active_status(
                stealth=stealth,
                flush_digest=bool(args.get("flush_digest", True)),
            )
        return {"ok": False, "summary": "지원하지 않는 작업 요청이야."}


class JarvisBridgeClient:
    """Outbound HTTPS long-poll & heartbeat bridge client (zero port-forwarding)."""

    def __init__(
        self,
        *,
        base_url: str,
        bridge_secret: str,
        executor: OrcaExecutor,
        pubg_detector: Callable[[], bool] = detect_pubg_active,
        http_request: Optional[Callable[[str, str, Dict[str, str], Optional[bytes], float], Tuple[int, bytes]]] = None,
        host_name: Optional[str] = None,
    ) -> None:
        self.base_url = validate_base_url(base_url)
        self.bridge_secret = str(bridge_secret or "").strip()
        if not self.bridge_secret:
            raise ValueError("JARVIS_BRIDGE_SECRET is required")
        self.executor = executor
        self.pubg_detector = pubg_detector
        self.http_request = http_request or self._default_http_request
        self.host_name = host_name or socket.gethostname()
        self.last_pubg_active = False
        self.stealth_mode = False
        self.dnd_active = False

    def _default_http_request(
        self,
        method: str,
        url: str,
        headers: Dict[str, str],
        body: Optional[bytes],
        timeout: float,
    ) -> Tuple[int, bytes]:
        req = urllib.request.Request(url=url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return int(resp.status), resp.read()
        except urllib.error.HTTPError as exc:
            return int(exc.code), exc.read()

    def _api(
        self,
        method: str,
        path: str,
        payload: Optional[Dict[str, Any]] = None,
        timeout: float = 30.0,
    ) -> Tuple[int, Dict[str, Any]]:
        url = f"{self.base_url}{path}"
        headers = {
            "x-jarvis-bridge-secret": self.bridge_secret,
            "Accept": "application/json",
        }
        data: Optional[bytes] = None
        if payload is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        status, raw = self.http_request(method, url, headers, data, timeout)
        parsed = _parse_json_or_none(raw.decode("utf-8", errors="replace"))
        return status, parsed if isinstance(parsed, dict) else {"raw": raw.decode("utf-8", errors="replace")}

    def send_heartbeat(self) -> Dict[str, Any]:
        now_pubg = bool(self.pubg_detector())
        was_pubg = self.last_pubg_active
        self.last_pubg_active = now_pubg

        status, body = self._api(
            "POST",
            "/api/jarvis/bridge/heartbeat",
            {
                "pubgActive": now_pubg,
                "host": self.host_name,
                "version": BRIDGE_VERSION,
            },
            timeout=10.0,
        )
        if status == 200:
            self.stealth_mode = bool(body.get("stealthMode", self.stealth_mode))
            self.dnd_active = bool(body.get("dndActive", self.dnd_active))

        # Flush local DigestQueue automatically when TslGame.exe exits
        flushed_local = None
        if was_pubg and not now_pubg and not self.dnd_active and len(self.executor.digest_queue) > 0:
            flushed_local = self.executor.digest_queue.flush_briefing(stealth=self.stealth_mode, max_lines=3)
            self.push_completion(flushed_local["summary"], urgent=False, category="digest_flush")

        return {"status": status, "body": body, "pubgActive": now_pubg, "flushedLocal": flushed_local}

    def push_completion(self, summary: str, *, urgent: bool = False, category: str = "completion") -> Dict[str, Any]:
        queued = self.executor.digest_queue.push(
            summary,
            urgent=urgent,
            pubg_active=self.last_pubg_active,
            dnd_active=self.dnd_active,
            category=category,
        )
        if queued["buffered"]:
            return {"ok": True, "buffered": True, "localQueueCount": queued["count"], "reason": queued["reason"]}
        status, body = self._api(
            "POST",
            "/api/jarvis/bridge/push",
            {"summary": summary, "urgent": urgent, "category": category},
            timeout=10.0,
        )
        return {"ok": status == 200, "buffered": False, "status": status, "body": body}

    def poll_once(self, wait_ms: int = DEFAULT_POLL_WAIT_MS) -> List[Dict[str, Any]]:
        clamped = max(0, min(25000, int(wait_ms)))
        status, body = self._api(
            "GET",
            f"/api/jarvis/bridge/poll?waitMs={clamped}",
            None,
            timeout=(clamped / 1000.0) + 10.0,
        )
        if status != 200:
            return []
        commands = body.get("commands")
        if not isinstance(commands, list):
            return []

        results: List[Dict[str, Any]] = []
        for cmd in commands:
            if not isinstance(cmd, dict):
                continue
            cmd_id = str(cmd.get("commandId") or "").strip()
            outcome = self.executor.execute_command(cmd)
            if cmd_id:
                self._api(
                    "POST",
                    "/api/jarvis/bridge/result",
                    {
                        "commandId": cmd_id,
                        "ok": bool(outcome.get("ok", False)),
                        "summary": str(outcome.get("summary") or ""),
                        "data": outcome.get("data"),
                        "push": False,
                    },
                    timeout=10.0,
                )
            results.append({"commandId": cmd_id, "outcome": outcome})
        return results

    def run_forever(
        self,
        *,
        poll_wait_ms: int = DEFAULT_POLL_WAIT_MS,
        heartbeat_interval: float = DEFAULT_HEARTBEAT_INTERVAL_SEC,
    ) -> None:
        last_hb = 0.0
        backoff = 1.0
        while True:
            try:
                now = time.monotonic()
                if now - last_hb >= heartbeat_interval:
                    self.send_heartbeat()
                    last_hb = now
                self.poll_once(wait_ms=poll_wait_ms)
                backoff = 1.0
            except KeyboardInterrupt:
                break
            except Exception as exc:
                sys.stderr.write(f"[jarvis-bridge] transient error: {type(exc).__name__}\n")
                time.sleep(backoff)
                backoff = min(20.0, backoff * 2.0)


# ── Built-in Offline Self-Test Suite (--self-test) ────────────────────────────
class _JarvisBridgeSelfTest(unittest.TestCase):
    def test_detect_pubg_active_windows_mock(self) -> None:
        def runner_on(cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            self.assertEqual(cmd[0], "tasklist")
            return 0, '"TslGame.exe","12345","Console","1","4,200,000 K"\r\n', ""

        def runner_off(_cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            return 0, "INFO: No tasks are running which match the specified criteria.\r\n", ""

        self.assertTrue(detect_pubg_active(runner=runner_on, platform_name="nt"))
        self.assertFalse(detect_pubg_active(runner=runner_off, platform_name="nt"))
        self.assertFalse(detect_pubg_active(runner=runner_on, platform_name="posix"))

    def test_dispatch_to_orca_list_args_and_dry_run(self) -> None:
        seen_cmds: List[List[str]] = []

        def fake_runner(cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            seen_cmds.append(list(cmd))
            return 0, "Sent", ""

        ex = OrcaExecutor(runner=fake_runner, dry_run=False)
        res = ex.dispatch_to_orca("인스타 릴스 3개 예약 확인해 줘")
        self.assertTrue(res["ok"])
        self.assertEqual(
            seen_cmds[0],
            [
                "orca",
                "orchestration",
                "send",
                "--to",
                "bot:chongmu",
                "--type",
                "handoff",
                "--subject",
                "자비스 음성 지시",
                "--body",
                "인스타 릴스 3개 예약 확인해 줘",
            ],
        )

        dry = OrcaExecutor(runner=fake_runner, dry_run=True)
        res_dry = dry.dispatch_to_orca("드라이런 테스트")
        self.assertTrue(res_dry["ok"])
        self.assertEqual(len(seen_cmds), 1)  # runner NOT invoked in dry-run
        self.assertEqual(len(dry.dry_run_log), 1)

    def test_needs_you_summary_stealth_and_jargon_strip(self) -> None:
        fake_items = [
            {
                "number": 701,
                "status": "needs-you",
                "title": "이주형님 199,000원 입금 1002-4781-4797 PR #844 deadbeef 확인",
                "recommended_option": "승인",
            }
        ]

        def fake_runner(_cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            return 0, json.dumps({"items": fake_items}, ensure_ascii=False), ""

        ex = OrcaExecutor(runner=fake_runner)
        normal = ex.get_needs_you_summary(stealth=False)
        self.assertTrue(normal["ok"])
        self.assertNotIn("deadbeef", normal["summary"])
        self.assertNotIn("PR #844", normal["summary"])

        stealth = ex.get_needs_you_summary(stealth=True)
        self.assertTrue(stealth["ok"])
        self.assertNotIn("199,000", stealth["summary"])
        self.assertNotIn("1002-4781-4797", stealth["summary"])
        self.assertNotIn("이주형", stealth["summary"])

    def test_approve_needs_you_redline_guard_and_expected_version(self) -> None:
        recorded: List[List[str]] = []

        def fake_runner(cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            recorded.append(list(cmd))
            if cmd[1:4] == ["bot", "item", "show"]:
                num = cmd[4]
                if num == "901":
                    return 0, json.dumps({"version": 7, "title": "결제 환불 150,000원 처리"}), ""
                return 0, json.dumps({"version": 3, "title": "블로그 썸네일 시안 선택"}), ""
            return 0, "Updated", ""

        ex = OrcaExecutor(runner=fake_runner)

        # Redline blocked when confirmed=False
        r1 = ex.approve_needs_you(901, "환불 진행", confirmed=False)
        self.assertFalse(r1["ok"])
        self.assertTrue(r1["needs_confirmation"])
        self.assertTrue(r1["redline"])

        # Redline blocked even on earphone_tap silent approve
        r2 = ex.approve_needs_you(901, "권장안 승인", confirmed=True, source="earphone_tap")
        self.assertFalse(r2["ok"])
        self.assertTrue(r2["needs_confirmation"])
        self.assertTrue(r2["redline"])

        # Non-redline allowed on earphone_tap silent approve with expected-version
        r3 = ex.approve_needs_you(902, "A 시안 선택", confirmed=True, source="earphone_tap")
        self.assertTrue(r3["ok"])
        self.assertIn("--expected-version", recorded[-1])
        self.assertIn("3", recorded[-1])

        # Redline allowed when explicit vocal confirmed=True
        r4 = ex.approve_needs_you(901, "환불 진행", confirmed=True, source="voice")
        self.assertTrue(r4["ok"])
        self.assertIn("--expected-version", recorded[-1])
        self.assertIn("7", recorded[-1])

    def test_digest_queue_pubg_buffering_and_3line_flush_on_exit(self) -> None:
        pubg_state = {"on": True}
        sent_http: List[Tuple[str, str, Dict[str, Any]]] = []

        def fake_http(
            method: str,
            url: str,
            _headers: Dict[str, str],
            body: Optional[bytes],
            _timeout: float,
        ) -> Tuple[int, bytes]:
            payload = json.loads(body.decode("utf-8")) if body else {}
            sent_http.append((method, url, payload))
            return 200, json.dumps({"ok": True, "stealthMode": False, "dndActive": False}).encode("utf-8")

        dq = DigestQueue()
        ex = OrcaExecutor(runner=lambda _c, _t: (0, "[]", ""), digest_queue=dq)
        client = JarvisBridgeClient(
            base_url="https://mriacademy.gg",
            bridge_secret="unit-test-secret",
            executor=ex,
            pubg_detector=lambda: pubg_state["on"],
            http_request=fake_http,
            host_name="test-pc",
        )

        client.send_heartbeat()
        self.assertTrue(client.last_pubg_active)

        # Push 4 non-urgent events while PUBG is running -> all buffered locally
        for i in range(1, 5):
            out = client.push_completion(f"작업 {i}번 정상 완료됐어.", urgent=False)
            self.assertTrue(out["buffered"])
        self.assertEqual(len(dq), 4)

        # Exit PUBG -> heartbeat auto-flushes max 3-line digest push
        pubg_state["on"] = False
        hb = client.send_heartbeat()
        self.assertIsNotNone(hb["flushedLocal"])
        self.assertEqual(hb["flushedLocal"]["count"], 4)
        self.assertIn("외 1건", hb["flushedLocal"]["summary"])
        self.assertEqual(len(dq), 0)
        self.assertTrue(any(u.endswith("/api/jarvis/bridge/push") for _, u, _ in sent_http))

    def test_poll_execute_result_round_trip(self) -> None:
        http_calls: List[Tuple[str, str, Any]] = []

        def fake_http(
            method: str,
            url: str,
            _headers: Dict[str, str],
            body: Optional[bytes],
            _timeout: float,
        ) -> Tuple[int, bytes]:
            parsed = json.loads(body.decode("utf-8")) if body else None
            http_calls.append((method, url, parsed))
            if "/api/jarvis/bridge/poll" in url:
                return (
                    200,
                    json.dumps(
                        {
                            "ok": True,
                            "commands": [
                                {
                                    "commandId": "cmd_test_1",
                                    "tool": "get_active_status",
                                    "args": {"stealth": False},
                                }
                            ],
                        }
                    ).encode("utf-8"),
                )
            return 200, json.dumps({"ok": True}).encode("utf-8")

        def fake_runner(_cmd: Sequence[str], _timeout: float) -> Tuple[int, str, str]:
            return (
                0,
                json.dumps(
                    {
                        "items": [
                            {"number": 1, "status": "in-progress", "title": "작업 A"},
                            {"number": 2, "status": "needs-you", "title": "작업 B"},
                        ]
                    },
                    ensure_ascii=False,
                ),
                "",
            )

        ex = OrcaExecutor(runner=fake_runner)
        client = JarvisBridgeClient(
            base_url="http://127.0.0.1:3000",
            bridge_secret="unit-test-secret",
            executor=ex,
            http_request=fake_http,
        )
        results = client.poll_once(wait_ms=100)
        self.assertEqual(len(results), 1)
        self.assertTrue(results[0]["outcome"]["ok"])
        result_posts = [p for m, u, p in http_calls if m == "POST" and u.endswith("/api/jarvis/bridge/result")]
        self.assertEqual(len(result_posts), 1)
        self.assertEqual(result_posts[0]["commandId"], "cmd_test_1")
        self.assertIn("진행 중 1건", result_posts[0]["summary"])


def run_self_test() -> int:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(_JarvisBridgeSelfTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    return 0 if result.wasSuccessful() else 1


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Jarvis Live Voice — Main PC Orca Bridge")
    parser.add_argument("--self-test", action="store_true", help="Run built-in offline unit tests")
    parser.add_argument("--dry-run", action="store_true", help="Log orca mutations without executing them")
    parser.add_argument("--url", default=os.environ.get("JARVIS_BRIDGE_URL", ""), help="Backend base URL")
    parser.add_argument("--orca-bin", default=os.environ.get("ORCA_BIN", "orca"), help="Path to orca CLI binary")
    parser.add_argument("--poll-wait-ms", type=int, default=DEFAULT_POLL_WAIT_MS, help="Long-poll wait ms")
    parser.add_argument(
        "--heartbeat-sec",
        type=float,
        default=DEFAULT_HEARTBEAT_INTERVAL_SEC,
        help="Heartbeat interval seconds",
    )
    args = parser.parse_args(argv)

    if args.self_test:
        return run_self_test()

    secret = os.environ.get("JARVIS_BRIDGE_SECRET", "").strip()
    if not args.url:
        sys.stderr.write("Missing --url or JARVIS_BRIDGE_URL\n")
        return 2
    if not secret:
        sys.stderr.write("Missing JARVIS_BRIDGE_SECRET\n")
        return 2

    executor = OrcaExecutor(orca_bin=args.orca_bin, dry_run=args.dry_run)
    client = JarvisBridgeClient(
        base_url=args.url,
        bridge_secret=secret,
        executor=executor,
    )
    sys.stdout.write(
        f"[jarvis-bridge] starting v{BRIDGE_VERSION} dry_run={args.dry_run} target={client.base_url}\n"
    )
    sys.stdout.flush()
    client.run_forever(poll_wait_ms=args.poll_wait_ms, heartbeat_interval=args.heartbeat_sec)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
