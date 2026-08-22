/** Subsequence fuzzy score: contiguous runs and word starts score higher. 0 = no match. */
export function fuzzyScore(query: string, target: string): number {
	const q = query.toLowerCase();
	const t = target.toLowerCase();
	let qi = 0;
	let score = 0;
	let streak = 0;
	for (let ti = 0; ti < t.length && qi < q.length; ti++) {
		if (t[ti] === q[qi]) {
			streak++;
			score += 1 + streak * 2 + (ti === 0 || t[ti - 1] === " " ? 4 : 0);
			qi++;
		} else {
			streak = 0;
		}
	}
	return qi === q.length ? score : 0;
}
