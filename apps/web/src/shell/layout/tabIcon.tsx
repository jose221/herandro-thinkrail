import {
	RiAndroidFill,
	RiAndroidLine,
	RiApps2Fill,
	RiApps2Line,
	RiBookOpenFill,
	RiBookOpenLine,
	RiBugFill,
	RiBugLine,
	RiChat2Fill,
	RiChat2Line,
	RiCodeSSlashLine,
	RiDatabase2Fill,
	RiDatabase2Line,
	RiDiscussFill,
	RiDiscussLine,
	RiDonutChartFill,
	RiDonutChartLine,
	RiFileFill,
	RiFileLine,
	RiFileTextFill,
	RiFileTextLine,
	RiFolder2Fill,
	RiFolder2Line,
	RiGitBranchLine,
	RiGitForkLine,
	RiGitPullRequestFill,
	RiGitPullRequestLine,
	RiGlobalFill,
	RiGlobalLine,
	RiLayout2Fill,
	RiLayout2Line,
	RiLineChartFill,
	RiLineChartLine,
	RiListCheck3,
	RiPlayList2Fill,
	RiPlayList2Line,
	RiPlugFill,
	RiPlugLine,
	RiRobot2Fill,
	RiRobot2Line,
	RiSendPlaneFill,
	RiSendPlaneLine,
	RiServerFill,
	RiServerLine,
	RiShapesFill,
	RiShapesLine,
	RiShieldCheckLine,
	RiSlideshow3Fill,
	RiSlideshow3Line,
	RiStackFill,
	RiStackLine,
	RiTaskFill,
	RiTaskLine,
	RiTerminalBoxFill,
	RiTerminalBoxLine,
	RiTerminalWindowFill,
	RiTerminalWindowLine,
} from "@remixicon/react";
import { FileTypeIcon } from "@thinkrail/ui/file-icon";
import type { ReactNode } from "react";
import { CustomIcon } from "../../components/CustomIcon";
import { defaultHostTerminalIndex } from "../../lib";
import type { LayoutTab } from "./types";

export function tabIcon(tab: LayoutTab, active = false, cls = "size-14 shrink-0"): ReactNode {
	switch (tab.kind) {
		case "file":
			return <FileTypeIcon path={tab.path} active={active} className={cls} />;
		case "diff":
			return active ? (
				<RiGitPullRequestFill className={cls} />
			) : (
				<RiGitPullRequestLine className={cls} />
			);
		case "changes":
			return <CustomIcon name={active ? "file-diff-fill" : "file-diff-line"} className={cls} />;
		case "chat":
		case "acp-chat":
			return active ? <RiChat2Fill className={cls} /> : <RiChat2Line className={cls} />;
		case "db-query":
			return <RiCodeSSlashLine className={cls} />;
		case "db-diagram":
			return <RiGitForkLine className={cls} />;
		case "report":
			return active ? <RiFileTextFill className={cls} /> : <RiFileTextLine className={cls} />;
		case "presentation":
			return active ? <RiSlideshow3Fill className={cls} /> : <RiSlideshow3Line className={cls} />;
		case "document":
			return <RiListCheck3 className={cls} />;
		case "extension":
			return active ? <RiApps2Fill className={cls} /> : <RiApps2Line className={cls} />;
		case "resource":
			if (tab.resource === "subagent")
				return active ? <RiRobot2Fill className={cls} /> : <RiRobot2Line className={cls} />;
			if (tab.resource === "mcp")
				return active ? <RiPlugFill className={cls} /> : <RiPlugLine className={cls} />;
			return active ? <RiTerminalBoxFill className={cls} /> : <RiTerminalBoxLine className={cls} />;
		case "terminal":
			if (defaultHostTerminalIndex(tab.name) !== null) {
				return active ? (
					<RiTerminalWindowFill className={cls} />
				) : (
					<RiTerminalWindowLine className={cls} />
				);
			}
			return active ? <RiTerminalBoxFill className={cls} /> : <RiTerminalBoxLine className={cls} />;
		case "tool":
			switch (tab.tool) {
				case "projects":
					return active ? <RiFolder2Fill className={cls} /> : <RiFolder2Line className={cls} />;
				case "specs":
					return active ? <RiBookOpenFill className={cls} /> : <RiBookOpenLine className={cls} />;
				case "files":
					return active ? <RiFileFill className={cls} /> : <RiFileLine className={cls} />;
				case "review":
					return active ? <RiDiscussFill className={cls} /> : <RiDiscussLine className={cls} />;
				case "plan":
					return active ? <RiTaskFill className={cls} /> : <RiTaskLine className={cls} />;
				case "artifacts":
					return active ? <RiShapesFill className={cls} /> : <RiShapesLine className={cls} />;
				case "emulator":
					return active ? <RiAndroidFill className={cls} /> : <RiAndroidLine className={cls} />;
				case "browser":
					return active ? <RiGlobalFill className={cls} /> : <RiGlobalLine className={cls} />;
				case "requests":
					return active ? <RiSendPlaneFill className={cls} /> : <RiSendPlaneLine className={cls} />;
				case "memory":
					return active ? <RiLineChartFill className={cls} /> : <RiLineChartLine className={cls} />;
				case "git":
					return <RiGitBranchLine className={cls} />;
				case "debug":
					return active ? <RiBugFill className={cls} /> : <RiBugLine className={cls} />;
				case "context":
					return active ? (
						<RiDonutChartFill className={cls} />
					) : (
						<RiDonutChartLine className={cls} />
					);
				case "resources":
					return active ? <RiStackFill className={cls} /> : <RiStackLine className={cls} />;
				case "sandboxTerminal":
					return (
						<span className="relative inline-flex">
							{active ? (
								<RiTerminalWindowFill className={cls} />
							) : (
								<RiTerminalWindowLine className={cls} />
							)}
							<RiShieldCheckLine className="absolute -right-2 -bottom-2 size-8 text-feedback-success" />
						</span>
					);
				case "runs":
					return active ? <RiPlayList2Fill className={cls} /> : <RiPlayList2Line className={cls} />;
				case "ssh":
					return active ? <RiServerFill className={cls} /> : <RiServerLine className={cls} />;
				case "database":
					return active ? <RiDatabase2Fill className={cls} /> : <RiDatabase2Line className={cls} />;
				case "reports":
					return active ? <RiFileTextFill className={cls} /> : <RiFileTextLine className={cls} />;
				case "presentations":
					return active ? (
						<RiSlideshow3Fill className={cls} />
					) : (
						<RiSlideshow3Line className={cls} />
					);
				default:
					return active ? <RiLayout2Fill className={cls} /> : <RiLayout2Line className={cls} />;
			}
	}
}
