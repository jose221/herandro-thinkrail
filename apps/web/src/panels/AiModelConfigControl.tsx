import type {
	AcpClientConfig,
	AcpModelSelection,
	ThinkingLevel,
	WireModel,
} from "@thinkrail/contracts";
import { cn } from "@thinkrail/ui/utils";
import { AcpWorkspacePicker, type SelectedAcpModel } from "@/acp";
import {
	type DefaultPairOption,
	ModelEffortPicker,
	type ModelSelection,
} from "@/chat/ModelEffortPicker";
import type { ModelPreferences } from "@/chat/useModelPreferences";

export function toSelectedAcpModel(
	selection: AcpModelSelection | null | undefined,
	acpClients: readonly AcpClientConfig[],
): SelectedAcpModel | null {
	if (!selection) return null;
	const client = acpClients.find((candidate) => candidate.id === selection.clientId);
	if (client && !client.enabled) return null;
	const clientName = selection.clientName || client?.name || selection.clientId;
	return {
		clientId: selection.clientId,
		clientName,
		...(selection.model
			? {
					model: {
						configId: selection.model.configId,
						value: selection.model.value,
						label: selection.model.label ?? selection.model.value,
					},
				}
			: {}),
		...(selection.effort
			? {
					effort: {
						configId: selection.effort.configId,
						value: selection.effort.value,
						label: selection.effort.label ?? selection.effort.value,
					},
				}
			: {}),
	};
}

export function toAcpModelSelection(selection: SelectedAcpModel | null): AcpModelSelection | null {
	if (!selection) return null;
	return {
		clientId: selection.clientId,
		clientName: selection.clientName,
		...(selection.model
			? {
					model: {
						configId: selection.model.configId,
						value: selection.model.value,
						label: selection.model.label,
					},
				}
			: {}),
		...(selection.effort
			? {
					effort: {
						configId: selection.effort.configId,
						value: selection.effort.value,
						label: selection.effort.label,
					},
				}
			: {}),
	};
}

export function AiModelConfigControl({
	models,
	currentModel,
	level,
	refreshing,
	onRefresh,
	preferences,
	defaultOption,
	selectedAcp,
	onSelectNormal,
	onSelectNormalLevel,
	onSelectAcp,
	projectId,
	workspaceId,
	container,
	disabled = false,
	fitContainer = false,
	canSetDefault = false,
	tabIndex,
	className,
	testId = "model-selector",
	acpTriggerTestId = "ai-acp-picker-trigger",
	acpClearTestId = "ai-acp-clear",
}: {
	models: WireModel[];
	currentModel: WireModel | null;
	level: ThinkingLevel;
	refreshing: boolean;
	onRefresh: (force: boolean) => void;
	preferences: ModelPreferences;
	defaultOption?: DefaultPairOption | undefined;
	selectedAcp: SelectedAcpModel | null;
	onSelectNormal: (selection: ModelSelection) => void;
	onSelectNormalLevel: (level: ThinkingLevel) => void;
	onSelectAcp: (selection: SelectedAcpModel | null) => void;
	projectId?: string | undefined;
	workspaceId?: string | undefined;
	container?: HTMLElement | null | undefined;
	disabled?: boolean | undefined;
	fitContainer?: boolean | undefined;
	canSetDefault?: boolean | undefined;
	tabIndex?: number | undefined;
	className?: string | undefined;
	testId?: string | undefined;
	acpTriggerTestId?: string | undefined;
	acpClearTestId?: string | undefined;
}) {
	return (
		<div className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-6", className)}>
			{selectedAcp ? null : (
				<ModelEffortPicker
					models={models}
					current={currentModel}
					level={level}
					refreshing={refreshing}
					onRefresh={onRefresh}
					preferences={preferences}
					{...(defaultOption ? { defaultOption } : {})}
					container={container ?? null}
					fitContainer={fitContainer}
					canSetDefault={canSetDefault}
					{...(tabIndex !== undefined ? { tabIndex } : {})}
					testId={testId}
					className="max-w-full"
					onSelect={onSelectNormal}
					onSelectLevel={onSelectNormalLevel}
				/>
			)}
			<AcpWorkspacePicker
				{...(projectId ? { projectId } : {})}
				{...(workspaceId ? { workspaceId } : {})}
				selected={selectedAcp}
				disabled={disabled}
				container={container ?? null}
				triggerVariant="button"
				triggerTestId={acpTriggerTestId}
				clearTestId={acpClearTestId}
				onSelect={onSelectAcp}
			/>
		</div>
	);
}
