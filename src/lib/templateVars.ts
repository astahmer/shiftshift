/**
 * Snippet template variables: {{date}} {{time}} {{clipboard}}
 * Unknown placeholders are left untouched. Pure + injectable for tests.
 */
export interface Vars {
	now?: Date;
	clipboard?: string;
}

export function expandTemplate(text: string, vars: Vars = {}): string {
	const now = vars.now ?? new Date();
	return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
		switch (name) {
			case "date":
				return now.toLocaleDateString(undefined, {
					year: "numeric",
					month: "short",
					day: "numeric",
				});
			case "time":
				return now.toLocaleTimeString(undefined, {
					hour: "2-digit",
					minute: "2-digit",
				});
			case "clipboard":
				return vars.clipboard ?? "";
			default:
				return `{{${name}}}`;
		}
	});
}
