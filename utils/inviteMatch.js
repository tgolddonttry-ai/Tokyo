function validCount(uses) {
  return Number.isSafeInteger(uses) && uses >= 0;
}

// لا يرسل ديسكورد رمز الدعوة مع حدث الانضمام. نطابق الدفعة كاملةً أو نتركها بلا نسبة.
function matchBatch(before, after, members) {
  const unknown = { code: null, retry: false };
  if (!members.length) return unknown;

  // قد تختفي دعوة بعد آخر استخدام لها، ولا نعرف رصيد دعوة ظهرت مستخدمةً لأول مرة.
  for (const code of before.keys()) {
    if (!after.has(code)) return unknown;
  }

  let code = null;
  let increase = 0;
  for (const [key, uses] of after) {
    if (!validCount(uses)) return unknown;
    if (!before.has(key)) {
      if (uses > 0) return unknown;
      continue;
    }

    const previous = before.get(key);
    if (!validCount(previous) || uses < previous) return unknown;
    if (uses === previous) continue;
    if (code !== null) return unknown;
    code = key;
    increase = uses - previous;
  }

  // قد يتأخر تحديث العدّادات عن وصول أحداث الانضمام.
  if (increase < members.length) return { code: null, retry: true };
  if (increase > members.length) return unknown;
  return { code, retry: false };
}

module.exports = { matchBatch };
