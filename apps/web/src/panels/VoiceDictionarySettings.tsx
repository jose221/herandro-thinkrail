import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { Button, IconButton } from "@thinkrail/ui/button";
import {
	Dialog,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogPanel,
	DialogTitle,
} from "@thinkrail/ui/dialog";
import { Input } from "@thinkrail/ui/input";
import { useCallback, useEffect, useState } from "react";
import { SettingsGroup, SettingsRow } from "@/settingsKit";
import { toast } from "@/store";
import { getTransport } from "@/transport";

type DictName = "esToEn" | "enToEs" | "fixes";

interface DictSnapshot {
	fileBytes: number;
	messageCount: number;
	esToEn: Record<string, string>;
	enToEs: Record<string, string>;
	fixes: Record<string, string>;
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function VoiceDictionarySettings() {
	const t = useT();
	const [snapshot, setSnapshot] = useState<DictSnapshot | null>(null);
	const [dict, setDict] = useState<DictName>("esToEn");
	const [term, setTerm] = useState("");
	const [spoken, setSpoken] = useState("");
	const [modalOpen, setModalOpen] = useState(false);

	const load = useCallback(async () => {
		try {
			const res = await getTransport().request("tts.dictList", {});
			setSnapshot(res);
		} catch {
			// Host may not expose tts.dictList yet.
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const handleAdd = async () => {
		const k = term.trim();
		const v = spoken.trim();
		if (!k || !v) return;
		try {
			const res = await getTransport().request("tts.dictUpsert", {
				dict,
				term: k,
				spoken: v,
			});
			setSnapshot(res);
			setTerm("");
			setSpoken("");
		} catch (err) {
			toast.error(err instanceof Error ? err.message : "Could not save entry");
		}
	};

	const handleDelete = async (target: DictName, key: string) => {
		try {
			const res = await getTransport().request("tts.dictDelete", { dict: target, term: key });
			setSnapshot(res);
		} catch {
			// ignore
		}
	};

	const handleClearAll = async () => {
		try {
			const res = await getTransport().request("tts.dictClear", { scope: "all" });
			setSnapshot(res);
			toast.success(t("tts.dict.clearSuccess"));
		} catch {
			// ignore
		}
	};

	const esCount = Object.keys(snapshot?.esToEn ?? {}).length;
	const enCount = Object.keys(snapshot?.enToEs ?? {}).length;
	const fixCount = Object.keys(snapshot?.fixes ?? {}).length;
	const totalEntries = esCount + enCount + fixCount;

	return (
		<SettingsGroup title={t("tts.dict.title")} testId="settings-tts-dict">
			<SettingsRow
				rowId="tts-dict-summary"
				label={`speech-cache.json · ${formatBytes(snapshot?.fileBytes ?? 0)}`}
				description={t("tts.dict.description")}
				control={
					<div className="flex flex-wrap items-center gap-6">
						<Button
							variant="outline"
							size="s"
							onClick={() => {
								void load();
								setModalOpen(true);
							}}
						>
							{`${t("tts.dict.showEntries")} (${totalEntries})`}
						</Button>
						<Button
							variant="outline"
							size="s"
							tone="danger"
							iconLeft={RiDeleteBinLine}
							onClick={() => void handleClearAll()}
						>
							{t("tts.dict.clearAll")}
						</Button>
					</div>
				}
			/>

			<div className="flex flex-col gap-8 border-t border-border-muted py-8">
				<div className="flex flex-wrap items-center gap-8 tr-text-metadata text-text-muted">
					<span>
						{t("tts.dict.esToEn")}: {esCount}
					</span>
					<span>·</span>
					<span>
						{t("tts.dict.enToEs")}: {enCount}
					</span>
					<span>·</span>
					<span>
						{t("tts.dict.fixes")}: {fixCount}
					</span>
					<span>·</span>
					<span>
						{snapshot?.messageCount ?? 0} {t("tts.dict.messagesCached")}
					</span>
				</div>

				<div className="flex flex-wrap items-center gap-6">
					<select
						aria-label={t("tts.dict.title")}
						value={dict}
						onChange={(e) => {
							const v = e.currentTarget.value;
							if (v === "esToEn" || v === "enToEs" || v === "fixes") setDict(v);
						}}
						className="h-control-m rounded-md bg-control-bg px-8 text-text-default tr-text-metadata"
					>
						<option value="esToEn">{t("tts.dict.esToEn")}</option>
						<option value="enToEs">{t("tts.dict.enToEs")}</option>
						<option value="fixes">{t("tts.dict.fixes")}</option>
					</select>
					<Input
						value={term}
						placeholder={t("tts.dict.termPlaceholder")}
						className="w-160"
						onChange={(e) => setTerm(e.target.value)}
					/>
					<Input
						value={spoken}
						placeholder={t("tts.dict.spokenPlaceholder")}
						className="w-160"
						onChange={(e) => setSpoken(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") void handleAdd();
						}}
					/>
					<Button
						variant="outline"
						size="s"
						iconLeft={RiAddLine}
						disabled={!term.trim() || !spoken.trim()}
						onClick={() => void handleAdd()}
					>
						{t("tts.dict.add")}
					</Button>
				</div>
			</div>

			<Dialog open={modalOpen} onOpenChange={setModalOpen}>
				<DialogPanel className="max-h-[75vh] w-full max-w-560 gap-12">
					<DialogHeader>
						<DialogTitle>{`${t("tts.dict.title")} (${totalEntries})`}</DialogTitle>
						<DialogDescription>{`speech-cache.json · ${formatBytes(snapshot?.fileBytes ?? 0)}`}</DialogDescription>
					</DialogHeader>
					<div className="min-h-0 flex-1 overflow-y-auto pr-4">
						{totalEntries === 0 ? (
							<div className="py-16 text-center text-text-muted tr-text-metadata">
								{t("tts.dict.empty")}
							</div>
						) : (
							<div className="flex flex-col divide-y divide-border-muted">
								{(["esToEn", "enToEs", "fixes"] as const).flatMap((name) =>
									Object.entries(snapshot?.[name] ?? {}).map(([k, v]) => (
										<div
											key={`${name}:${k}`}
											className="flex items-center justify-between gap-8 py-6 tr-text-metadata"
										>
											<div className="flex min-w-0 items-center gap-8">
												<span className="shrink-0 text-text-muted">
													{name === "esToEn"
														? t("tts.dict.esToEn")
														: name === "enToEs"
															? t("tts.dict.enToEs")
															: t("tts.dict.fixes")}
												</span>
												<span className="truncate text-text-default">{k}</span>
												<span className="text-text-muted">→</span>
												<span className="truncate text-primary">{v}</span>
											</div>
											<IconButton
												variant="ghost"
												size="s"
												tone="danger"
												icon={RiDeleteBinLine}
												label={t("common.delete")}
												onClick={() => void handleDelete(name, k)}
											/>
										</div>
									)),
								)}
							</div>
						)}
					</div>
					<DialogFooter>
						<Button
							variant="ghost"
							size="s"
							tone="danger"
							iconLeft={RiDeleteBinLine}
							disabled={totalEntries === 0}
							onClick={() => void handleClearAll()}
						>
							{t("tts.dict.clearAll")}
						</Button>
						<Button variant="outline" size="s" onClick={() => setModalOpen(false)}>
							{t("common.close")}
						</Button>
					</DialogFooter>
				</DialogPanel>
			</Dialog>
		</SettingsGroup>
	);
}
