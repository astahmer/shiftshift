/**
 * Auth helpers for the atproto adapter.
 *
 * v0.1 ships app-password sessions (com.atproto.server.createSession) as the
 * pragmatic path against the spaces-alpha PDS. The product target is full
 * OAuth with DPoP space credentials once the alpha stabilizes — the Store
 * adapter only needs `getToken()`, so swapping providers is contained here.
 */

export interface AtprotoSession {
	accessJwt: string;
	refreshJwt: string;
	did: string;
	handle: string;
}

export async function createAppPasswordSession(
	pdsUrl: string,
	identifier: string,
	appPassword: string,
): Promise<AtprotoSession> {
	const res = await fetch(
		`${pdsUrl.replace(/\/$/, "")}/xrpc/com.atproto.server.createSession`,
		{
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ identifier, password: appPassword }),
		},
	);
	if (!res.ok) {
		throw new Error(`createSession failed: ${res.status} ${await res.text()}`);
	}
	return (await res.json()) as AtprotoSession;
}
