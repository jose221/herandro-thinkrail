declare module "*?worker" {
	const WorkerConstructor: new () => Worker;
	export default WorkerConstructor;
}

declare module "*.css";

declare module "monaco-editor/language/typescript/monaco.contribution.js" {
	interface TypeScriptModeConfiguration {
		readonly completionItems?: boolean;
		readonly hovers?: boolean;
		readonly documentSymbols?: boolean;
		readonly definitions?: boolean;
		readonly references?: boolean;
		readonly documentHighlights?: boolean;
		readonly rename?: boolean;
		readonly diagnostics?: boolean;
		readonly documentRangeFormattingEdits?: boolean;
		readonly signatureHelp?: boolean;
		readonly onTypeFormattingEdits?: boolean;
		readonly codeActions?: boolean;
		readonly inlayHints?: boolean;
	}
	interface TypeScriptDefaults {
		readonly modeConfiguration: TypeScriptModeConfiguration;
		setModeConfiguration(configuration: TypeScriptModeConfiguration): void;
	}
	export const typescriptDefaults: TypeScriptDefaults;
	export const javascriptDefaults: TypeScriptDefaults;
}
