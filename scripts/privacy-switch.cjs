"use strict";
// 개인정보처리방침(privacy.html)에서 넣고 빼는 글 — 유비서 DM · 사진 읽기 · 수업 피드백 안내(2027년 1월 2일 고지 · 1월 9일 시행).
//   아래 ON 값만 바꾸고  node scripts/privacy-switch.cjs  를 돌리면 privacy.html 의 표시된 자리만 다시 쓴다.
//   안 켠 글은 privacy.html 에 남지 않는다. 값과 화면이 다르면 scripts/terms-jan9.test.cjs 가 멈춘다.
const fs = require("fs");
const path = require("path");

const ON = Object.freeze({
  google: false,    // 유비서 봇이 Google 도 쓴다(Anthropic 이 답하지 못할 때). 오너 12/31: 뺀다 — 봇에서도 1월 9일 전에 꺼져 있어야 맞다
  aiOff: true,      // 유비서 DM 의 [AI 답 끄기] 단추가 있다(오너 12/31: 1월 9일 전에 만든다)
  eraseDm: false,   // DM 으로 「내 기록을 지워 주세요」라고 보내면 지워 준다
  dmYear: true,     // 유비서 DM 대화와 질문 기록을 1년 뒤에 지운다(오너 12/31: 1월 9일 전에 만든다)
  nameMask: false,  // 수업 피드백과 예약 한 줄도 수강생 이름을 가린 뒤 AI 로 보낸다(고친 서버가 실제로 올라간 뒤에만 true)
});

const row = (a, b) => `      <tr><td>${a}</td><td>${b}</td></tr>`;
const blocks = (on) => ({
  "dm-keep": on.dmYear ? "        <li>유비서 DM 대화와 질문 기록: 작성일부터 1년</li>" : "",
  "lesson-use": [
    row("수업 피드백 다듬기", `트레이너가 수업 뒤에 쓴 피드백 글(수강생 이름이나 닉네임${on.nameMask ? "은 가린 뒤 보냄" : "이 들어 있을 수 있음"}). 사이트에 올릴 글로 다듬을 때만`),
    row("수업 예약 정리", `트레이너가 적은 예약 한 줄(수강생 이름${on.nameMask ? "은 가린 뒤 보냄" : "이 들어 있을 수 있음"}). 자동으로 읽지 못한 때만`),
  ].join("\n"),
  "ai-mask": row("보내기 전 처리", "글에서는 이름, 디스코드 번호, 연락처, 계좌번호, 결제 상태를 자동으로 가립니다. 자동 처리라 일부가 남을 수 있습니다. 사진은 가리지 않으므로 사진 속 닉네임이 그대로 전달됩니다. "
    + (on.nameMask ? "수업 피드백과 예약 한 줄도 수강생 이름을 가린 뒤 전달됩니다" : "수업 피드백과 예약 한 줄은 이름을 가리지 않고 전달됩니다")),
  "ai-company": [
    row("받는 회사와 연락처", "Anthropic, PBC (privacy@anthropic.com)" + (on.google ? "<br>Google LLC (googlekrsupport@google.com): 앞 회사가 답하지 못할 때" : "")),
    row("국가", on.google ? "미국 등 Google 데이터센터가 있는 국가" : "미국"),
  ].join("\n"),
  "ai-keep": row("보관 기간", (on.google ? "Anthropic 30일 이내, Google 55일." : "30일 이내.") + " 이용 규칙 위반 확인이나 법에 따라 더 오래 보관될 수 있습니다"),
  // 단추가 없을 때의 첫 문장은 지금 할 수 있는 방법만 적는다
  "ai-refuse": row("거부하는 방법", (on.aiOff
    ? "유비서 DM에서 [AI 답 끄기]를 누르거나 「AI 답 꺼 줘」라고 보내시면 그때부터 보내지 않고, 문의는 운영진이 직접 답해 드립니다. 방에서 부르실 때에도 함께 꺼집니다. 이미 보낸 글은 위 기간이 지나면 지워집니다."
    : "유비서에게 글을 보내지 않고 운영진에게 직접 문의하셔도 됩니다.") + " 사진은 올리지 않고 운영진에게 점수를 알려 주셔도 됩니다. 수업 피드백과 예약에 AI를 쓰지 않기를 원하시면 유비서 DM이나 아래 이메일로 알려 주세요. 수업에는 불이익이 없습니다"),
  "dm-erase": on.eraseDm ? "    <p style=\"margin:8px 0 0\">유비서 DM 대화와 질문 기록은 유비서에게 DM으로 「내 기록을 지워 주세요」라고 보내시면 본인 확인 후 7일 이내에 지웁니다.</p>" : "",
});

// html 의 <!-- sw:이름 --> … <!-- /sw:이름 --> 사이만 바꾼다. 자리가 하나씩 꼭 있어야 한다.
function apply(html, on = ON) {
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  let out = html.replace(/\r\n/g, "\n");
  for (const [name, body] of Object.entries(blocks(on))) {
    const re = new RegExp(`(<!-- sw:${name} -->\\n)[\\s\\S]*?([ ]*<!-- /sw:${name} -->)`, "g");
    if ((out.match(re) || []).length !== 1) throw new Error(`privacy.html 에 자리 「${name}」이 하나가 아니에요`);
    out = out.replace(re, (_, a, b) => a + (body ? body + "\n" : "") + b);
  }
  return out.replace(/\n/g, eol);
}

module.exports = { ON, apply };

if (require.main === module) {
  const f = path.join(__dirname, "..", "privacy.html");
  const was = fs.readFileSync(f, "utf8"), now = apply(was);
  if (now !== was) fs.writeFileSync(f, now);
  console.log(now === was ? "바뀐 것이 없어요" : "privacy.html 을 다시 썼어요", JSON.stringify(ON));
}
