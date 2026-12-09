import {
	type RemixiconComponentType,
	RiAngularjsLine,
	RiBracesLine,
	RiCodeSSlashLine,
	RiCss3Line,
	RiDatabase2Line,
	RiFileCodeLine,
	RiFileFill,
	RiFileImageLine,
	RiFileLine,
	RiFileList3Line,
	RiFileLockLine,
	RiFileMusicLine,
	RiFilePdf2Line,
	RiFileSettingsLine,
	RiFileTextLine,
	RiFileVideoLine,
	RiFileZipLine,
	RiGitBranchLine,
	RiHtml5Line,
	RiJavaLine,
	RiJavascriptLine,
	RiMarkdownLine,
	RiPhpLine,
	RiReactjsLine,
	RiSvelteLine,
	RiTableLine,
	RiTerminalBoxLine,
	RiVuejsLine,
} from "@remixicon/react";
import { cn } from "./utils";

export type FileIconKind =
	| "typescript"
	| "typescript-react"
	| "javascript"
	| "javascript-react"
	| "go"
	| "rust"
	| "python"
	| "json"
	| "markdown"
	| "text"
	| "html"
	| "css"
	| "scss"
	| "vue"
	| "svelte"
	| "angular"
	| "java"
	| "kotlin"
	| "php"
	| "ruby"
	| "c"
	| "cpp"
	| "csharp"
	| "dotnet"
	| "swift"
	| "dart"
	| "zig"
	| "lua"
	| "shell"
	| "sql"
	| "graphql"
	| "yaml"
	| "toml"
	| "config"
	| "docker"
	| "git"
	| "env"
	| "lock"
	| "xml"
	| "csv"
	| "image"
	| "svg"
	| "video"
	| "audio"
	| "pdf"
	| "archive"
	| "spec"
	| "unknown";

export interface ResolvedFileIcon {
	kind: FileIconKind;
	colorClass: string;
}

const EXACT_FILENAMES: Readonly<Record<string, FileIconKind>> = {
	"package.json": "json",
	"package-lock.json": "lock",
	"pnpm-lock.yaml": "lock",
	"yarn.lock": "lock",
	"bun.lock": "lock",
	"bun.lockb": "lock",
	"cargo.toml": "rust",
	"cargo.lock": "lock",
	"composer.json": "php",
	"composer.lock": "lock",
	"global.json": "dotnet",
	"directory.build.props": "dotnet",
	"go.mod": "go",
	"go.sum": "go",
	dockerfile: "docker",
	"docker-compose.yml": "docker",
	"docker-compose.yaml": "docker",
	"compose.yml": "docker",
	"compose.yaml": "docker",
	".dockerignore": "docker",
	".gitignore": "git",
	".gitattributes": "git",
	".gitmodules": "git",
	".env": "env",
	".env.local": "env",
	".env.development": "env",
	".env.production": "env",
	".env.test": "env",
	".env.example": "env",
	makefile: "shell",
	justfile: "shell",
	"spec.md": "spec",
	"readme.md": "markdown",
	license: "text",
	"license.md": "text",
	"license.txt": "text",
};

const EXTENSION_MAP: Readonly<Record<string, FileIconKind>> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "typescript-react",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	jsx: "javascript-react",
	go: "go",
	rs: "rust",
	py: "python",
	pyi: "python",
	pyw: "python",
	ipynb: "python",
	json: "json",
	jsonc: "json",
	json5: "json",
	jsonl: "json",
	md: "markdown",
	mdx: "markdown",
	markdown: "markdown",
	txt: "text",
	log: "text",
	rtf: "text",
	html: "html",
	htm: "html",
	astro: "html",
	css: "css",
	scss: "scss",
	sass: "scss",
	less: "scss",
	vue: "vue",
	svelte: "svelte",
	java: "java",
	kt: "kotlin",
	kts: "kotlin",
	php: "php",
	phtml: "php",
	rb: "ruby",
	rake: "ruby",
	gemspec: "ruby",
	c: "c",
	h: "c",
	cpp: "cpp",
	cc: "cpp",
	cxx: "cpp",
	hpp: "cpp",
	hh: "cpp",
	cs: "csharp",
	csx: "csharp",
	fs: "dotnet",
	fsx: "dotnet",
	csproj: "dotnet",
	fsproj: "dotnet",
	sln: "dotnet",
	slnx: "dotnet",
	razor: "dotnet",
	cshtml: "dotnet",
	swift: "swift",
	dart: "dart",
	zig: "zig",
	lua: "lua",
	sh: "shell",
	bash: "shell",
	zsh: "shell",
	fish: "shell",
	ps1: "shell",
	bat: "shell",
	cmd: "shell",
	sql: "sql",
	sqlite: "sql",
	prisma: "sql",
	graphql: "graphql",
	gql: "graphql",
	yaml: "yaml",
	yml: "yaml",
	toml: "toml",
	ini: "config",
	cfg: "config",
	conf: "config",
	properties: "config",
	editorconfig: "config",
	env: "env",
	lock: "lock",
	xml: "xml",
	plist: "xml",
	xhtml: "xml",
	csv: "csv",
	tsv: "csv",
	svg: "svg",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	avif: "image",
	bmp: "image",
	ico: "image",
	mp4: "video",
	webm: "video",
	mov: "video",
	mkv: "video",
	mp3: "audio",
	wav: "audio",
	ogg: "audio",
	flac: "audio",
	pdf: "pdf",
	zip: "archive",
	tar: "archive",
	gz: "archive",
	tgz: "archive",
	bz2: "archive",
	xz: "archive",
	"7z": "archive",
	rar: "archive",
};

const KIND_COLOR: Readonly<Record<FileIconKind, string>> = {
	typescript: "text-feedback-info",
	"typescript-react": "text-feedback-info",
	javascript: "text-feedback-info",
	"javascript-react": "text-feedback-info",
	go: "text-feedback-info",
	rust: "text-feedback-info",
	python: "text-feedback-info",
	json: "text-feedback-warning",
	markdown: "text-text-muted",
	text: "text-text-muted",
	html: "text-series-5",
	css: "text-series-5",
	scss: "text-series-5",
	vue: "text-series-5",
	svelte: "text-series-5",
	angular: "text-series-5",
	java: "text-feedback-info",
	kotlin: "text-feedback-info",
	php: "text-feedback-info",
	ruby: "text-feedback-info",
	c: "text-feedback-info",
	cpp: "text-feedback-info",
	csharp: "text-feedback-info",
	dotnet: "text-feedback-info",
	swift: "text-feedback-info",
	dart: "text-feedback-info",
	zig: "text-feedback-info",
	lua: "text-feedback-info",
	shell: "text-feedback-success",
	sql: "text-series-6",
	graphql: "text-series-6",
	yaml: "text-feedback-warning",
	toml: "text-feedback-warning",
	config: "text-feedback-warning",
	docker: "text-feedback-info",
	git: "text-feedback-success",
	env: "text-feedback-success",
	lock: "text-text-subtle",
	xml: "text-series-5",
	csv: "text-text-muted",
	image: "text-series-6",
	svg: "text-series-6",
	video: "text-series-6",
	audio: "text-series-6",
	pdf: "text-series-6",
	archive: "text-series-6",
	spec: "text-text-muted",
	unknown: "text-text-subtle",
};

const REMIX_BY_KIND: Readonly<Partial<Record<FileIconKind, RemixiconComponentType>>> = {
	"typescript-react": RiReactjsLine,
	javascript: RiJavascriptLine,
	"javascript-react": RiReactjsLine,
	json: RiBracesLine,
	markdown: RiMarkdownLine,
	text: RiFileTextLine,
	html: RiHtml5Line,
	css: RiCss3Line,
	scss: RiCss3Line,
	vue: RiVuejsLine,
	svelte: RiSvelteLine,
	angular: RiAngularjsLine,
	java: RiJavaLine,
	php: RiPhpLine,
	shell: RiTerminalBoxLine,
	sql: RiDatabase2Line,
	graphql: RiCodeSSlashLine,
	yaml: RiFileSettingsLine,
	toml: RiFileSettingsLine,
	config: RiFileSettingsLine,
	git: RiGitBranchLine,
	env: RiFileLockLine,
	lock: RiFileLockLine,
	xml: RiCodeSSlashLine,
	csv: RiTableLine,
	image: RiFileImageLine,
	svg: RiFileImageLine,
	video: RiFileVideoLine,
	audio: RiFileMusicLine,
	pdf: RiFilePdf2Line,
	archive: RiFileZipLine,
	spec: RiFileList3Line,
};

function baseName(path: string): string {
	const normalized = path.replaceAll("\\", "/");
	const slash = normalized.lastIndexOf("/");
	return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

export function resolveFileIcon(path: string): ResolvedFileIcon {
	const name = baseName(path).toLowerCase();
	if (name in EXACT_FILENAMES) {
		const kind = EXACT_FILENAMES[name] ?? "unknown";
		return { kind, colorClass: KIND_COLOR[kind] };
	}
	if (name.startsWith(".env.")) {
		return { kind: "env", colorClass: KIND_COLOR.env };
	}
	if (name.startsWith("dockerfile.")) {
		return { kind: "docker", colorClass: KIND_COLOR.docker };
	}
	if (name.endsWith(".d.ts")) {
		return { kind: "typescript", colorClass: KIND_COLOR.typescript };
	}
	const dot = name.lastIndexOf(".");
	const ext = dot > 0 ? name.slice(dot + 1) : "";
	const kind = (ext && EXTENSION_MAP[ext]) || "unknown";
	return { kind, colorClass: KIND_COLOR[kind] };
}

function TypeScriptGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<rect
				x="1.5"
				y="1.5"
				width="13"
				height="13"
				rx="2.2"
				stroke="currentColor"
				strokeWidth="1.3"
			/>
			<path
				d="M3.7 6.2h3.6M5.5 6.2v5.3M12 7.1c-.4-.6-1-.9-1.7-.9-.9 0-1.5.5-1.5 1.2 0 .7.5 1 1.5 1.2 1 .2 1.8.6 1.8 1.6 0 1-.8 1.5-1.9 1.5-.9 0-1.6-.4-2-1"
				stroke="currentColor"
				strokeWidth="1.25"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function GoGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<path
				d="M1.6 6.2h2.2M1.2 8.2h2.6M1.8 10.2h2M8.4 6.2c-.6-.7-1.4-1-2.3-1-1.6 0-2.7 1.2-2.7 2.8s1.1 2.8 2.7 2.8c1.5 0 2.5-1 2.5-2.5H6.5"
				stroke="currentColor"
				strokeWidth="1.3"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<circle cx="12.2" cy="8" r="2.3" stroke="currentColor" strokeWidth="1.3" />
		</svg>
	);
}

function RustGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<circle cx="8" cy="8" r="5.3" stroke="currentColor" strokeWidth="1.3" />
			<path
				d="M8 1.4v1.4M8 13.2v1.4M1.4 8h1.4M13.2 8h1.4M3.3 3.3l1 1M11.7 11.7l1 1M12.7 3.3l-1 1M4.3 11.7l-1 1M6.2 10.6V5.4h2.1c1 0 1.6.5 1.6 1.3s-.6 1.3-1.6 1.3H6.2M8.3 8l1.7 2.6"
				stroke="currentColor"
				strokeWidth="1.2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function PythonGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<path
				d="M8 2.2c-2.2 0-2.8.9-2.8 2.2v1.4h3v.8H4.3c-1.2 0-2.1.8-2.1 2.4s.8 2.4 2.1 2.4h.9V9.8c0-1.1.8-1.9 2-1.9h3c1.1 0 1.8-.7 1.8-1.8V4.4c0-1.3-.9-2.2-4-2.2Z"
				stroke="currentColor"
				strokeWidth="1.2"
				strokeLinejoin="round"
			/>
			<path
				d="M8 13.8c2.2 0 2.8-.9 2.8-2.2v-1.4h-3v-.8h3.9c1.2 0 2.1-.8 2.1-2.4s-.8-2.4-2.1-2.4h-.9v1.6c0 1.1-.8 1.9-2 1.9h-3c-1.1 0-1.8.7-1.8 1.8v1.7c0 1.3.9 2.2 4 2.2Z"
				stroke="currentColor"
				strokeWidth="1.2"
				strokeLinejoin="round"
			/>
			<circle cx="6.7" cy="4.2" r="0.6" fill="currentColor" />
			<circle cx="9.3" cy="11.8" r="0.6" fill="currentColor" />
		</svg>
	);
}

function DockerGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<path
				d="M2.2 8.4h9.8c.9 0 1.8-.4 2.3-1.1-.4-.3-1.1-.4-1.6-.2-.1-.6-.5-1.1-1-1.4-.4.5-.5 1.2-.3 1.8M2.2 8.4c0 2.8 2.1 4.6 5.2 4.6 3.3 0 5.6-1.8 6.4-4.6"
				stroke="currentColor"
				strokeWidth="1.2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			<rect x="3.4" y="5.7" width="1.9" height="1.7" stroke="currentColor" strokeWidth="1.1" />
			<rect x="6" y="5.7" width="1.9" height="1.7" stroke="currentColor" strokeWidth="1.1" />
			<rect x="8.6" y="5.7" width="1.9" height="1.7" stroke="currentColor" strokeWidth="1.1" />
			<rect x="6" y="3.4" width="1.9" height="1.7" stroke="currentColor" strokeWidth="1.1" />
		</svg>
	);
}

function DotnetGlyph({ className }: { className?: string }) {
	return (
		<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className={className}>
			<rect
				x="1.5"
				y="1.5"
				width="13"
				height="13"
				rx="2.2"
				stroke="currentColor"
				strokeWidth="1.3"
			/>
			<path
				d="M6.8 6.1c-.4-.5-1-.8-1.6-.8-1.2 0-2 .9-2 2.7s.8 2.7 2 2.7c.7 0 1.2-.3 1.6-.8M9.3 5.5l-.6 5M11.6 5.5l-.6 5M8.2 7.1h4.1M7.9 9.1h4.1"
				stroke="currentColor"
				strokeWidth="1.15"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

export function FileTypeIcon({
	path,
	active = false,
	muted = false,
	className = "size-14 shrink-0",
}: {
	path: string;
	active?: boolean;
	muted?: boolean;
	className?: string;
}) {
	const { kind, colorClass } = resolveFileIcon(path);
	const tone = muted ? "text-text-subtle" : colorClass;
	const cls = cn(className, tone);

	switch (kind) {
		case "typescript":
			return <TypeScriptGlyph className={cls} />;
		case "go":
			return <GoGlyph className={cls} />;
		case "rust":
			return <RustGlyph className={cls} />;
		case "python":
			return <PythonGlyph className={cls} />;
		case "docker":
			return <DockerGlyph className={cls} />;
		case "csharp":
		case "dotnet":
			return <DotnetGlyph className={cls} />;
		case "unknown": {
			const Fallback = active ? RiFileFill : RiFileLine;
			return <Fallback aria-hidden="true" className={cls} />;
		}
		default: {
			const Icon = REMIX_BY_KIND[kind] ?? RiFileCodeLine;
			return <Icon aria-hidden="true" className={cls} />;
		}
	}
}
