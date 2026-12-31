import { RiLoader4Line, RiStopCircleLine, RiVolumeUpLine } from "@remixicon/react";
import { useT } from "@thinkrail/locales/react";
import { IconButton, withIconClass } from "@thinkrail/ui/button";
import { readTtsConfig } from "./config";
import { speakMessage, useTtsPlayerState } from "./player";

const SpinningLoader = withIconClass(RiLoader4Line, "motion-safe:animate-spin");

export function ReadAloudButton({ messageId, text }: { messageId: string; text: string }) {
	const t = useT();
	const player = useTtsPlayerState();
	if (!readTtsConfig().enabled || !text.trim()) return null;

	const isActive = player.activeId === messageId;
	const isPreparing = isActive && player.phase === "preparing";
	const isPlaying = isActive && player.phase === "playing";

	return (
		<IconButton
			icon={isPreparing ? SpinningLoader : isPlaying ? RiStopCircleLine : RiVolumeUpLine}
			label={isActive ? t("tts.stop") : t("tts.read")}
			variant="ghost"
			size="s"
			selected={isActive}
			data-testid="message-read-aloud"
			onClick={() => void speakMessage(messageId, text)}
		/>
	);
}
