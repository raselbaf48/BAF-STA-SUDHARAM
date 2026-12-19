// Strict Distribution-based duty allocation — BAF STA SUDHARAM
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
): { first: AllocPerson; second: AllocPerson }[] | null => {
  const targets = dutyTargets(people, days);
  // User-selected 1st-day persons must get at least that one duty.
  for (const n of [firstName, secondName]) {
    if ((targets.get(n) || 0) < 1) {
      const donor = people.filter(p => p.name !== n && (targets.get(p.name) || 0) > 1)
        .sort((a, b) => (targets.get(b.name) || 0) - (targets.get(a.name) || 0))[0];
      if (donor) { targets.set(donor.name, (targets.get(donor.name) || 0) - 1); targets.set(n, 1); }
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
    if (day === 0) {
      const first = people.find(p => p.name === firstName);
      const second = people.find(p => p.name === secondName && p.name !== firstName);
      if (!first || !second) return false;
      const u1 = book(first, 0, '1st'); const u2 = book(second, 0, '2nd');
      rows.push({ first, second });
      if (feasible(1) && dfs(1)) return true;
      rows.pop(); u2(); u1();
      return false;
    }
    for (const first of candidates('1st', day, '')) {
      const u1 = book(first, day, '1st');
      for (const second of candidates('2nd', day, first.name)) {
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

// Allocate one post strictly from Distribution. Relaxes only the minimum
// day-difference (never count/sequence) if the exact rules cannot fill.
export const allocateStrict = (
  allPeople: AllocPerson[], days: number, firstName: string, secondName: string,
  sbyEligible: (p: AllocPerson) => boolean,
): AllocDay[] => {
  const people = allPeople.filter(p => p.perWeek > 0 && p.seq.length > 0);
  if (!people.length || days <= 0) return [];
  const baseDiff = (p: AllocPerson) => Math.max(1, Math.round(p.interval) || 1);
  let rows: { first: AllocPerson; second: AllocPerson }[] | null = null;
  for (const relax of [0, 1, 2, 3]) {
    rows = solve(people, days, firstName, secondName, p => Math.max(1, baseDiff(p) - relax), 400000);
    if (rows) break;
  }
  if (!rows) {
    // Last resort: sequence + count only (min difference 1).
    rows = solve(people, days, firstName, secondName, () => 1, 400000) || [];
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
