// Strict Distribution-based duty allocation — BAF STATION SUDHARAM
// Allocate MUST maintain the Distribution table: each person's Duty/Week
// (duty count over the range, proportional), Days Interval (minimum day
// difference between two duties) and Shift pattern (chronological sequence
// of 1st/2nd boxes, repeating cyclically). Persons with Duty/Week blank/0
// or no shift box set get NO duty.

export type AllocPerson = {
  name: string;
  bd: string;
  interval: number; // Days Interval from Distribution
  perWeek: number; // Duty/Week from Distribution
  seq: string[]; // shift boxes in order, e.g. ['1st', '2nd'] or ['2nd', '1st', '2nd']
};

export type AllocDay = { first: AllocPerson; second: AllocPerson; sby: string };
// Manual anchors: per day index, persons the user set manually. Auto
// allocation keeps them fixed and follows the rules from/around them.
export type AllocAnchor = { first?: string; second?: string };

// Duty-count targets over the range: proportional to Duty/Week, scaled so
// the total fills exactly 2 duties/day, largest-remainder rounding.
export const dutyTargets = (people: AllocPerson[], days: number): Map<string, number> => {
  const totalSlots = days * 2;
  const sumPerWeek = people.reduce((a, p) => a + p.perWeek, 0) || 1;
  const raw = people.map(p => (p.perWeek / sumPerWeek) * totalSlots);
  const targets = raw.map(r => Math.floor(r));
  let left = totalSlots - targets.reduce((a, b) => a + b, 0);
  const order = people.map((_, i) => i).sort((a, b) => (raw[b] - targets[b]) - (raw[a] - targets[a]));
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length) { targets[order[k]]++; left--; }
  return new Map(people.map((p, i) => [p.name, targets[i]]));
};

type State = {
  remaining: Map<string, number>;
  lastDuty: Map<string, number>;
  seqPos: Map<string, number>; // next index into seq (cyclic); -1 = offset not chosen yet
  dutyDays: Map<string, number[]>;
};

const solve = (
  people: AllocPerson[], days: number, firstName: string, secondName: string,
  minDiffOf: (p: AllocPerson) => number, nodeLimit: number,
  anchors?: (AllocAnchor | undefined)[],
): { first: AllocPerson; second: AllocPerson }[] | null => {
  const targets = dutyTargets(people, days);
  // User-selected 1st-day persons must get at least that one duty.
  const anchorNames = [...new Set([firstName, secondName,
    ...(anchors || []).flatMap(a => [a?.first, a?.second]).filter(Boolean) as string[]])];
  for (const n of anchorNames) {
    // Target must cover every manual anchor duty for this person.
    const need = Math.max(1, (anchors || []).filter(a => a?.first === n || a?.second === n).length
      + ((firstName === n || secondName === n) && !anchors?.[0] ? 1 : 0));
    while ((targets.get(n) || 0) < need) {
      const donor = people.filter(p => p.name !== n && (targets.get(p.name) || 0) > 1)
        .sort((a, b) => (targets.get(b.name) || 0) - (targets.get(a.name) || 0))[0];
      if (!donor) break;
      targets.set(donor.name, (targets.get(donor.name) || 0) - 1);
      targets.set(n, (targets.get(n) || 0) + 1);
    }
  }
  const st: State = {
    remaining: new Map(targets),
    lastDuty: new Map(),
    seqPos: new Map(people.map(p => [p.name, -1])),
    dutyDays: new Map(people.map(p => [p.name, []])),
  };
  const rows: { first: AllocPerson; second: AllocPerson }[] = [];
  let nodes = 0;

  // Can this person take `shift` as their next duty? Returns the seqPos to
  // store after booking, or null. Offset is chosen on first duty so the
  // chronological sequence follows the Distribution boxes cyclically.
  const seqAfter = (p: AllocPerson, shift: string): number | null => {
    const pos = st.seqPos.get(p.name) ?? -1;
    if (pos >= 0) return p.seq[pos % p.seq.length] === shift ? pos + 1 : null;
    const idx = p.seq.indexOf(shift);
    return idx >= 0 ? idx + 1 : null;
  };
  const gapOk = (p: AllocPerson, day: number) => {
    const last = st.lastDuty.get(p.name);
    return last === undefined || day - last >= minDiffOf(p);
  };
  // Forward check: everyone can still fit their remaining duties.
  const feasible = (nextDay: number): boolean => {
    for (const p of people) {
      const rem = st.remaining.get(p.name) || 0;
      if (!rem) continue;
      const last = st.lastDuty.get(p.name);
      const earliest = Math.max(nextDay, last === undefined ? nextDay : last + minDiffOf(p));
      if (earliest > days - 1) return false;
      const maxFit = Math.floor((days - 1 - earliest) / Math.max(1, minDiffOf(p))) + 1;
      if (rem > maxFit) return false;
    }
    return true;
  };
  const urgency = (p: AllocPerson, day: number) => {
    const rem = st.remaining.get(p.name) || 0;
    const last = st.lastDuty.get(p.name);
    const earliest = Math.max(day, last === undefined ? day : last + minDiffOf(p));
    const slots = Math.max(1, Math.floor((days - 1 - earliest) / Math.max(1, minDiffOf(p))) + 1);
    return rem / slots;
  };
  const candidates = (shift: string, day: number, exclude: string) =>
    people
      .filter(p => p.name !== exclude && (st.remaining.get(p.name) || 0) > 0 && gapOk(p, day) && seqAfter(p, shift) !== null)
      .sort((a, b) => urgency(b, day) - urgency(a, day) || (st.remaining.get(b.name) || 0) - (st.remaining.get(a.name) || 0));

  const book = (p: AllocPerson, day: number, shift: string) => {
    const prev = { rem: st.remaining.get(p.name) || 0, last: st.lastDuty.get(p.name), pos: st.seqPos.get(p.name) ?? -1 };
    st.remaining.set(p.name, prev.rem - 1);
    st.lastDuty.set(p.name, day);
    const after = seqAfter(p, shift);
    // Forced 1st-day pick whose shift is not in their boxes: keep sequence
    // from the first box for the following duties.
    st.seqPos.set(p.name, after !== null ? after : 1);
    st.dutyDays.get(p.name)!.push(day);
    return () => {
      st.remaining.set(p.name, prev.rem);
      if (prev.last === undefined) st.lastDuty.delete(p.name); else st.lastDuty.set(p.name, prev.last);
      st.seqPos.set(p.name, prev.pos);
      st.dutyDays.get(p.name)!.pop();
    };
  };

  const dfs = (day: number): boolean => {
    if (day >= days) return people.every(p => (st.remaining.get(p.name) || 0) === 0);
    if (++nodes > nodeLimit) return false;
    const anchor = anchors?.[day];
    const firstCands = day === 0 || anchor?.first
      ? people.filter(p => p.name === (anchor?.first || firstName))
      : candidates('1st', day, '');
    for (const first of firstCands) {
      const u1 = book(first, day, '1st');
      const secondCands = day === 0 || anchor?.second
        ? people.filter(p => p.name === (anchor?.second || secondName) && p.name !== first.name)
        : candidates('2nd', day, first.name);
      for (const second of secondCands) {
        const u2 = book(second, day, '2nd');
        rows.push({ first, second });
        if (feasible(day + 1) && dfs(day + 1)) return true;
        rows.pop(); u2();
        if (nodes > nodeLimit) { u1(); return false; }
      }
      u1();
    }
    return false;
  };
  return dfs(0) ? rows : null;
};

// Exact Days Interval solver (user rule, 2026-12-20): interval = exact gap
// days with NO duty after a duty; the next duty MUST fall exactly
// interval+1 days later, in any shift (e.g. Rasel/Touhidul interval 3:
// duty today, next 3 days no duty, 4th day duty must). `exactMin` = only
// persons with interval >= exactMin get the hard exact rule; the rest keep
// min-difference = interval and are prioritised once overdue. Shift-box
// sequence and Duty/Week count are preferences (combo scoring), because
// exact interval for everyone at once cannot fill 2 duties/day with the
// current MT Garage intervals (verified by exhaustive search: no first-day
// pair works over 7 or 15 days), so allocateStrict tries exact-for-all
// first, then exact for interval=3 (Rasel/Touhidul), then the old solver.
const exactSolve = (
  people: AllocPerson[], days: number, firstName: string, secondName: string,
  exactMin: number, nodeLimit: number,
  anchors?: (AllocAnchor | undefined)[],
): { first: AllocPerson; second: AllocPerson }[] | null => {
  const targets = dutyTargets(people, days);
  const rows: { first: AllocPerson; second: AllocPerson }[] = [];
  const last = new Map<string, number>();
  const pos = new Map<string, number>();
  const count = new Map<string, number>(people.map(p => [p.name, 0]));
  let nodes = 0;
  const isExact = (p: AllocPerson) => p.interval > 0 && (exactMin <= 1 || Math.round(p.interval) === exactMin);
  const pref = (p: AllocPerson) => p.seq[(pos.get(p.name) || 0) % p.seq.length];
  const available = (p: AllocPerson, day: number) => {
    const l = last.get(p.name);
    if (l === undefined) return true;
    // Exact persons: no duty during the interval gap days.
    return isExact(p) ? day - l > p.interval : day - l >= Math.max(1, Math.round(p.interval) || 1);
  };
  const dfs = (day: number): boolean => {
    if (day >= days) return true;
    if (++nodes > nodeLimit) return false;
    const mandatory = people.filter(p => isExact(p) && last.get(p.name) !== undefined && day - (last.get(p.name) as number) === Math.round(p.interval) + 1);
    if (mandatory.length > 2) return false;
    type Combo = { first: AllocPerson; second: AllocPerson; score: number };
    const combos: Combo[] = [];
    const gen = (shiftIdx: number, cur: AllocPerson[], used: Set<string>) => {
      if (shiftIdx === 2) {
        if (!mandatory.every(p => used.has(p.name))) return;
        let score = 0;
        cur.forEach((p, i) => {
          const shift = i === 0 ? '1st' : '2nd';
          if (pref(p) === shift) score += 4;
          if (p.seq.includes(shift)) score += 1;
          score += Math.max(-3, Math.min(3, (targets.get(p.name) || 0) - (count.get(p.name) || 0)));
          const l = last.get(p.name);
          if (l !== undefined && day - l >= Math.round(p.interval) + 1) score += 3; // overdue exact day
        });
        combos.push({ first: cur[0], second: cur[1], score });
        return;
      }
      const shift = shiftIdx === 0 ? '1st' : '2nd';
      const anchorName = shift === '1st' ? anchors?.[day]?.first : anchors?.[day]?.second;
      const cand = day === 0 || anchorName
        ? people.filter(p => p.name === (anchorName || (shift === '1st' ? firstName : secondName)) && !used.has(p.name))
        : people.filter(p => !used.has(p.name) && available(p, day));
      for (const p of cand) { cur.push(p); used.add(p.name); gen(shiftIdx + 1, cur, used); used.delete(p.name); cur.pop(); }
    };
    gen(0, [], new Set());
    combos.sort((a, b) => b.score - a.score);
    for (const combo of combos) {
      const saved = [combo.first, combo.second].map((p, i) => {
        const shift = i === 0 ? '1st' : '2nd';
        const entry = { p, last: last.get(p.name), pos: pos.get(p.name) };
        if (!pos.has(p.name)) pos.set(p.name, Math.max(0, p.seq.indexOf(shift)));
        pos.set(p.name, (pos.get(p.name) || 0) + 1);
        last.set(p.name, day);
        count.set(p.name, (count.get(p.name) || 0) + 1);
        return entry;
      });
      rows.push({ first: combo.first, second: combo.second });
      if (dfs(day + 1)) return true;
      rows.pop();
      for (const e of saved) {
        count.set(e.p.name, (count.get(e.p.name) || 0) - 1);
        if (e.last === undefined) last.delete(e.p.name); else last.set(e.p.name, e.last);
        if (e.pos === undefined) pos.delete(e.p.name); else pos.set(e.p.name, e.pos);
      }
      if (nodes > nodeLimit) return false;
    }
    return false;
  };
  return dfs(0) ? rows : null;
};

// Allocate one post strictly from Distribution. Exact Days Interval first
// (see exactSolve), then relaxes only the minimum day-difference.

export const allocateStrict = (
  allPeople: AllocPerson[], days: number, firstName: string, secondName: string,
  sbyEligible: (p: AllocPerson) => boolean,
  anchors?: (AllocAnchor | undefined)[],
): AllocDay[] => {
  const people = allPeople.filter(p => p.perWeek > 0 && p.seq.length > 0);
  if (!people.length || days <= 0) return [];
  const baseDiff = (p: AllocPerson) => Math.max(1, Math.round(p.interval) || 1);
  // Exact interval: everyone first, then interval=3 (Rasel/Touhidul rule).
  let rows: { first: AllocPerson; second: AllocPerson }[] | null =
    exactSolve(people, days, firstName, secondName, 1, 400000, anchors) ||
    exactSolve(people, days, firstName, secondName, 3, 400000, anchors);
  for (const relax of rows ? [] : [0, 1, 2, 3]) {
    rows = solve(people, days, firstName, secondName, p => Math.max(1, baseDiff(p) - relax), 400000, anchors);
    if (rows) break;
  }
  if (!rows) {
    // Last resort: sequence + count only (min difference 1).
    rows = solve(people, days, firstName, secondName, () => 1, 400000, anchors) || [];
  }
  // S/by: only low-duty (<=1/week) persons, no duty the day before/after.
  const dutyOn = rows.map(r => new Set([r.first.name, r.second.name]));
  const sbyCount = new Map<string, number>();
  return rows.map((r, day) => {
    const pool = people.filter(p => sbyEligible(p) && !dutyOn[day].has(p.name));
    const clean = pool.filter(p => !dutyOn[day - 1]?.has(p.name) && !dutyOn[day + 1]?.has(p.name));
    const cands = (clean.length ? clean : pool).sort((a, b) => (sbyCount.get(a.name) || 0) - (sbyCount.get(b.name) || 0));
    const sby = cands[0]?.name || '-';
    if (cands[0]) sbyCount.set(sby, (sbyCount.get(sby) || 0) + 1);
    return { ...r, sby };
  });
};
