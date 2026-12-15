import { RiArrowDownSLine, RiCheckLine, RiCloseLine, RiRobot2Line } from "@remixicon/react";
import type { AcpConfigOption } from "@thinkrail/contracts";
import { ACP_MODEL_CATALOG_PROTOCOL_VERSION } from "@thinkrail/contracts";
import { useT } from "@thinkrail/locales/react";
import { IconButton } from "@thinkrail/ui/button";
import {
	COMMAND_PICKER,
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
} from "@thinkrail/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@thinkrail/ui/popover";
import { cn } from "@thinkrail/ui/utils";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useAppStore } from "../store";
import { getTransport } from "../transport";
import { createAcpChatInTab } from "./openAcpChat";

export interface SelectedAcpModel {
	clientId: string;
	clientName: string;
	model?: {
		configId: string;
		value: string;
		label: string;
	};
}

function useAcpModelDiscovery({
	workspaceId,
	projectId,
}: {
	workspaceId?: string;
	projectId?: string;
}) {
	const status = useAppStore((state) => state.status);
	const protocolVersion = useAppStore((state) => state.protocolVersion);
	const connectionGeneration = useAppStore((state) => state.connectionGeneration);
	const clients = useAppStore((state) => state.acpClients);
	const [open, setOpen] = useState(false);
	const [loadingClientId, setLoadingClientId] = useState<string | null>(null);
	const [catalogs, setCatalogs] = useState<Record<string, AcpConfigOption[]>>({});
	const [failedClientIds, setFailedClientIds] = useState<Record<string, true>>({});
	const pickerOpenRef = useRef(false);
	const discoveryRunRef = useRef(0);
	const catalogGenerationRef = useRef(0);
	const modelRequestRef = useRef<{
		clientId: string;
		token: symbol;
		promise: Promise<void>;
	} | null>(null);
	const enabledClients = clients.filter((client) => client.enabled);
	const supported =
		status === "connected" &&
		protocolVersion !== null &&
		protocolVersion >= ACP_MODEL_CATALOG_PROTOCOL_VERSION;

	useEffect(() => {
		catalogGenerationRef.current += 1;
		discoveryRunRef.current += 1;
		pickerOpenRef.current = false;
		modelRequestRef.current = null;
		setOpen(false);
		setCatalogs({});
		setFailedClientIds({});
		setLoadingClientId(null);
	}, [clients, connectionGeneration, workspaceId, projectId]);

	const listModels = (clientId: string): Promise<void> => {
		const activeRequest = modelRequestRef.current;
		if (activeRequest) {
			return activeRequest.clientId === clientId
				? activeRequest.promise
				: activeRequest.promise.then(() => listModels(clientId));
		}

		const generation = catalogGenerationRef.current;
		const token = Symbol();
		setLoadingClientId(clientId);
		setFailedClientIds((current) => {
			const next = { ...current };
			delete next[clientId];
			return next;
		});
		const params = workspaceId
			? { workspaceId, clientId }
			: projectId
				? { projectId, clientId }
				: { clientId };
		const promise = getTransport()
			.request("acp.client.models", params)
			.then((options) => {
				if (generation === catalogGenerationRef.current) {
					setCatalogs((current) => ({ ...current, [clientId]: options }));
				}
			})
			.catch(() => {
				if (generation === catalogGenerationRef.current) {
					setFailedClientIds((current) => ({ ...current, [clientId]: true }));
				}
			})
			.finally(() => {
				if (modelRequestRef.current?.token !== token) return;
				modelRequestRef.current = null;
				if (generation === catalogGenerationRef.current) setLoadingClientId(null);
			});
		modelRequestRef.current = { clientId, token, promise };
		return promise;
	};

	const discoverModels = () => {
		const generation = catalogGenerationRef.current;
		discoveryRunRef.current += 1;
		const run = discoveryRunRef.current;
		void (async () => {
			for (const client of enabledClients) {
				if (
					!pickerOpenRef.current ||
					run !== discoveryRunRef.current ||
					generation !== catalogGenerationRef.current
				) {
					return;
				}
				if (catalogs[client.id] === undefined) await listModels(client.id);
			}
		})();
	};

	const setPickerOpen = (nextOpen: boolean) => {
		pickerOpenRef.current = nextOpen;
		setOpen(nextOpen);
		if (nextOpen) discoverModels();
		else discoveryRunRef.current += 1;
	};

	return {
		supported,
		enabledClients,
		open,
		setPickerOpen,
		loadingClientId,
		catalogs,
		failedClientIds,
		listModels,
	};
}

function AcpModelPopover({
	discovery,
	trigger,
	align,
	container,
	busyClientId = null,
	allowClientFallback = false,
	selected = null,
	popoverTestId,
	footer,
	onPickModel,
	onPickClient,
	onOpenChange,
}: {
	discovery: ReturnType<typeof useAcpModelDiscovery>;
	trigger: ReactNode;
	align: "start" | "end";
	container?: HTMLElement | null;
	busyClientId?: string | null;
	allowClientFallback?: boolean;
	selected?: SelectedAcpModel | null;
	popoverTestId: string;
	footer: ReactNode;
	onPickModel: (
		clientId: string,
		clientName: string,
		configOptionId: string,
		value: string,
		label: string,
	) => void;
	onPickClient?: ((clientId: string, clientName: string) => void) | undefined;
	onOpenChange?: ((open: boolean) => void) | undefined;
}) {
	const t = useT();
	const {
		enabledClients,
		open,
		setPickerOpen,
		loadingClientId,
		catalogs,
		failedClientIds,
		listModels,
	} = discovery;

	return (
		<Popover
			open={open}
			onOpenChange={(nextOpen) => {
				if (busyClientId !== null) return;
				setPickerOpen(nextOpen);
				onOpenChange?.(nextOpen);
			}}
		>
			{trigger}
			<PopoverContent
				align={align}
				container={container}
				{...(container ? { collisionBoundary: container } : {})}
				className="w-[min(24rem,calc(100vw-16px))] p-0"
				data-testid={popoverTestId}
			>
				<Command
					label={t("chat.acpPicker.search")}
					className={cn("min-h-0 bg-transparent", container && COMMAND_PICKER)}
				>
					<CommandInput placeholder={t("chat.acpPicker.search")} />
					<CommandList className="max-h-[min(50dvh,24rem)]">
						<CommandEmpty>{t("chat.acpPicker.noMatches")}</CommandEmpty>
						{enabledClients.map((client) => {
							const options = catalogs[client.id];
							return (
								<CommandGroup key={client.id} heading={client.name}>
									{failedClientIds[client.id] ? (
										<CommandItem
											value={`${client.name} ${t("chat.acpPicker.loadFailed")} ${t("chat.acpPicker.retry")}`}
											disabled={loadingClientId !== null || busyClientId !== null}
											data-testid={`acp-models-retry-${client.id}`}
											onSelect={() => {
												if (busyClientId !== null) return;
												void listModels(client.id);
											}}
										>
											{t("chat.acpPicker.loadFailed")} {t("chat.acpPicker.retry")}
										</CommandItem>
									) : options === undefined ? (
										<CommandItem
											value={`${client.name} ${t("chat.acpPicker.listModels")}`}
											disabled={loadingClientId !== null || busyClientId !== null}
											data-testid={`acp-models-discover-${client.id}`}
											onSelect={() => {
												if (busyClientId !== null) return;
												void listModels(client.id);
											}}
										>
											{loadingClientId === client.id
												? t("chat.acpPicker.loadingModels")
												: t("chat.acpPicker.listModels")}
										</CommandItem>
									) : options.length === 0 ? (
										allowClientFallback && onPickClient ? (
											<CommandItem
												value={`${client.name} ${t("panels.newWorkspace.useAcpClient", { name: client.name })}`}
												disabled={busyClientId !== null || loadingClientId !== null}
												data-testid={`acp-client-option-${client.id}`}
												onSelect={() => onPickClient(client.id, client.name)}
											>
												<span className="min-w-0 flex-1 truncate">
													{t("panels.newWorkspace.useAcpClient", { name: client.name })}
												</span>
												{selected?.clientId === client.id && !selected.model ? (
													<RiCheckLine className="size-14 shrink-0 text-primary" aria-hidden />
												) : null}
											</CommandItem>
										) : (
											<CommandItem value={`${client.id} ${t("chat.acpPicker.noModels")}`} disabled>
												{t("chat.acpPicker.noModels")}
											</CommandItem>
										)
									) : (
										options.flatMap((option) =>
											option.options.map((choice) => {
												const choiceLabel = choice.name || choice.value;
												const isSelected =
													selected?.clientId === client.id &&
													selected.model?.configId === option.id &&
													selected.model?.value === choice.value;
												return (
													<CommandItem
														key={`${option.id}:${choice.value}`}
														value={`${client.name} ${option.name} ${choice.name} ${choice.value}`}
														keywords={[option.id, option.name, choice.name, choice.value]}
														disabled={busyClientId !== null || loadingClientId !== null}
														data-testid="acp-model-option"
														data-client-id={client.id}
														data-config-id={option.id}
														data-model-value={choice.value}
														onSelect={() =>
															onPickModel(
																client.id,
																client.name,
																option.id,
																choice.value,
																choiceLabel,
															)
														}
													>
														<span className="min-w-0 flex-1 truncate">
															{option.options.length > 1 || options.length > 1
																? `${option.name}: ${choiceLabel}`
																: choiceLabel}
														</span>
														{isSelected ? (
															<RiCheckLine className="size-14 shrink-0 text-primary" aria-hidden />
														) : null}
														{busyClientId === client.id ? t("chat.acpPicker.opening") : null}
													</CommandItem>
												);
											}),
										)
									)}
								</CommandGroup>
							);
						})}
					</CommandList>
				</Command>
				<div className="flex flex-col gap-4 border-border-default border-t px-8 py-8">{footer}</div>
			</PopoverContent>
		</Popover>
	);
}

export function AcpModelPicker({
	workspaceId,
	onOpenChange,
}: {
	workspaceId: string;
	onOpenChange?: ((open: boolean) => void) | undefined;
}) {
	const t = useT();
	const discovery = useAcpModelDiscovery({ workspaceId });
	const [busyClientId, setBusyClientId] = useState<string | null>(null);
	const [startFailed, setStartFailed] = useState(false);
	const resetKey = `${workspaceId}:${discovery.enabledClients.map((c) => c.id).join(",")}`;
	const lastResetKeyRef = useRef(resetKey);

	useEffect(() => {
		if (lastResetKeyRef.current === resetKey) return;
		lastResetKeyRef.current = resetKey;
		setBusyClientId(null);
		setStartFailed(false);
		onOpenChange?.(false);
	}, [resetKey, onOpenChange]);

	if (!discovery.supported || discovery.enabledClients.length === 0) return null;

	const chooseModel = (
		clientId: string,
		_clientName: string,
		configOptionId: string,
		value: string,
	) => {
		if (busyClientId !== null || discovery.loadingClientId !== null) return;
		setBusyClientId(clientId);
		setStartFailed(false);
		void createAcpChatInTab(workspaceId, clientId, undefined, {
			configId: configOptionId,
			value,
		})
			.then((opened) => {
				if (opened) {
					discovery.setPickerOpen(false);
					onOpenChange?.(false);
				} else setStartFailed(true);
			})
			.catch(() => setStartFailed(true))
			.finally(() => setBusyClientId(null));
	};

	return (
		<AcpModelPopover
			discovery={discovery}
			align="end"
			busyClientId={busyClientId}
			popoverTestId="acp-model-picker"
			onPickModel={chooseModel}
			onOpenChange={onOpenChange}
			trigger={
				<PopoverTrigger asChild>
					<IconButton
						icon={RiRobot2Line}
						label={t("chat.acpPicker.open")}
						data-testid="acp-model-picker-trigger"
						onMouseDown={(e) => e.preventDefault()}
					/>
				</PopoverTrigger>
			}
			footer={
				<>
					{startFailed ? (
						<p role="alert" className="text-feedback-error tr-text-metadata">
							{t("chat.acpPicker.startFailed")}
						</p>
					) : null}
					<p className="text-text-muted tr-text-metadata">{t("chat.acpPicker.opensChat")}</p>
				</>
			}
		/>
	);
}

const WORKSPACE_ACP_PILL =
	"flex h-32 min-w-0 max-w-full items-center gap-8 rounded-sm border border-control-border-default bg-clip-padding bg-control-bg px-8 tr-text-ui text-text-default transition-colors hover:bg-control-bg-hovered focus-visible:focus-ring data-[open=true]:border-control-border-active data-[open=true]:bg-control-bg-selected";

export function AcpWorkspacePicker({
	projectId,
	workspaceId,
	selected,
	disabled = false,
	container,
	onSelect,
}: {
	projectId: string;
	workspaceId?: string | undefined;
	selected: SelectedAcpModel | null;
	disabled?: boolean | undefined;
	container?: HTMLElement | null | undefined;
	onSelect: (selection: SelectedAcpModel | null) => void;
}) {
	const t = useT();
	const discovery = useAcpModelDiscovery({
		...(workspaceId ? { workspaceId } : {}),
		projectId,
	});

	if (!discovery.supported || discovery.enabledClients.length === 0) return null;

	const selectedLabel = selected
		? selected.model
			? `${selected.clientName} · ${selected.model.label}`
			: selected.clientName
		: null;

	return (
		<div className="flex min-w-0 max-w-full items-center gap-4">
			<AcpModelPopover
				discovery={discovery}
				align="start"
				container={container ?? null}
				allowClientFallback
				selected={selected}
				popoverTestId="ws-acp-picker"
				onPickModel={(clientId, clientName, configId, value, label) => {
					onSelect({ clientId, clientName, model: { configId, value, label } });
					discovery.setPickerOpen(false);
				}}
				onPickClient={(clientId, clientName) => {
					onSelect({ clientId, clientName });
					discovery.setPickerOpen(false);
				}}
				trigger={
					selected ? (
						<PopoverTrigger
							type="button"
							disabled={disabled}
							data-open={discovery.open}
							data-testid="ws-acp-picker-trigger"
							className={WORKSPACE_ACP_PILL}
						>
							<RiRobot2Line className="size-14 shrink-0 text-primary" aria-hidden />
							<span className="truncate">{selectedLabel}</span>
							<RiArrowDownSLine className="size-16 shrink-0 text-text-muted" aria-hidden />
						</PopoverTrigger>
					) : (
						<PopoverTrigger asChild>
							<IconButton
								icon={RiRobot2Line}
								label={t("chat.acpPicker.open")}
								disabled={disabled}
								data-testid="ws-acp-picker-trigger"
								onMouseDown={(e) => e.preventDefault()}
							/>
						</PopoverTrigger>
					)
				}
				footer={
					<p className="text-text-muted tr-text-metadata">
						{t("panels.newWorkspace.acpPickerHint")}
					</p>
				}
			/>
			{selected ? (
				<IconButton
					icon={RiCloseLine}
					size="s"
					label={t("panels.newWorkspace.clearAcp")}
					disabled={disabled}
					data-testid="ws-acp-clear"
					onClick={() => onSelect(null)}
				/>
			) : null}
		</div>
	);
}
