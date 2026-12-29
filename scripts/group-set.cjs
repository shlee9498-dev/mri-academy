// 시험 전용 — node --require ./scripts/group-set.cjs. GROUP_SET=5,7,9 처럼 주면 그룹 레슨 숫자를 그 묶음으로 바꿔 놓고 시험을 돌린다. 운영 코드는 이 파일을 부르지 않는다.
"use strict";
const set = String(process.env.GROUP_SET || "").split(",").map(Number);
if (set.length === 3 && set.every(Number.isInteger)) require("../lesson-rules.js").GROUP_P.forEach((g, i) => { g.games = set[i]; });
