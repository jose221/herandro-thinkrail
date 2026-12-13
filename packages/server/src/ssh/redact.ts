const PRIVATE_KEY =
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const SENSITIVE_PAIR =
	/\b([A-Za-z0-9_.-]*(?:pass(?:word|wd)?|secret|token|api[_-]?key|private[_-]?key|credential|authorization)[A-Za-z0-9_.-]*)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"'\n]+)/gi;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g;
const URL_CREDENTIALS = /(\w[\w+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/g;
const TOKEN_SHAPES: readonly RegExp[] = [
	/\bsk-[A-Za-z0-9_-]{20,}\b/g,
	/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
	/\bAKIA[0-9A-Z]{16}\b/g,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
	/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

export const REDACTED = "[REDACTED]";

export interface RedactionResult {
	text: string;
	count: number;
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Best-effort masking of secrets in remote output before the agent sees it: private keys, `KEY=value`
 * pairs with sensitive names, bearer tokens, URL credentials, well-known token shapes, and the host's own
 * stored secret. It reduces accidental leaks; the real boundary is a least-privilege remote user.
 */
export function redactOutput(text: string, knownSecrets: readonly string[] = []): RedactionResult {
	let count = 0;
	const bump = (replacement: string) => () => {
		count += 1;
		return replacement;
	};
	let out = text.replace(PRIVATE_KEY, bump("[REDACTED PRIVATE KEY]"));
	out = out.replace(BEARER, (_m, scheme: string) => {
		count += 1;
		return `${scheme} ${REDACTED}`;
	});
	out = out.replace(SENSITIVE_PAIR, (_m, name: string, sep: string, value: string) => {
		if (value === REDACTED || /^(Bearer|Basic)$/i.test(value)) return _m;
		count += 1;
		return `${name}${sep}${REDACTED}`;
	});
	out = out.replace(URL_CREDENTIALS, (_m, prefix: string) => {
		count += 1;
		return `${prefix}${REDACTED}@`;
	});
	for (const shape of TOKEN_SHAPES) out = out.replace(shape, bump(REDACTED));
	for (const secret of knownSecrets) {
		if (secret.length < 4) continue;
		out = out.replace(new RegExp(escapeRegExp(secret), "g"), bump(REDACTED));
	}
	return { text: out, count };
}
