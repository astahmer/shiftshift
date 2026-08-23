/**
 * Pure list-navigation state machine for the overlay (unit-tested).
 */
export interface NavState {
	selected: number;
	navMode: boolean;
}

export const INITIAL_NAV: NavState = { selected: 0, navMode: false };

/** ArrowDown: enter the list at the current row first, then move down. */
export function moveDown(state: NavState, rowCount: number): NavState {
	if (rowCount <= 0) return state;
	if (!state.navMode) return { ...state, navMode: true };
	return { navMode: true, selected: Math.min(rowCount - 1, state.selected + 1) };
}

/** ArrowUp: move up; leaving the top exits list mode. */
export function moveUp(state: NavState): NavState {
	if (!state.navMode) return state;
	if (state.selected <= 0) return { selected: 0, navMode: false };
	return { ...state, selected: state.selected - 1 };
}
