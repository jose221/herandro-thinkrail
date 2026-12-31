import type { SlideData, SlideElement } from "@thinkrail/contracts";
import { randomId } from "@/lib";

/** Converts a Markdown report into structured 16:9 presentation slides with speaker notes. */
export function convertReportMarkdownToSlides(title: string, markdown: string): SlideData[] {
	const rawSections = markdown
		.split(/\n(?=#{1,2}\s+)/)
		.map((s) => s.trim())
		.filter(Boolean);

	const slides: SlideData[] = [
		{
			id: randomId("sld"),
			title: title || "Presentation",
			layout: "title",
			notes: `Introducción: ${title || "Presentación"}.`,
			elements: [
				{
					id: randomId("el"),
					type: "text",
					role: "title",
					text: title || "Presentation",
					x: 80,
					y: 220,
					width: 1120,
					height: 120,
					fontSize: 48,
					fontWeight: "bold",
					align: "center",
				},
				{
					id: randomId("el"),
					type: "text",
					role: "subtitle",
					text: "Generated from report",
					x: 160,
					y: 360,
					width: 960,
					height: 60,
					fontSize: 22,
					align: "center",
				},
			],
		},
	];

	for (const sec of rawSections.slice(0, 18)) {
		const lines = sec
			.split("\n")
			.map((l) => l.trim())
			.filter(Boolean);
		if (lines.length === 0) continue;
		const headingMatch = /^#{1,3}\s+(.*)$/.exec(lines[0] ?? "");
		const slideTitle = headingMatch ? (headingMatch[1] ?? "").trim() : title || "Section";
		const bodyLines = (headingMatch ? lines.slice(1) : lines)
			.map((l) =>
				l
					.replace(/^[-*+]\s+/, "")
					.replace(/^`{3}.*$/, "")
					.trim(),
			)
			.filter(Boolean)
			.slice(0, 8);
		const bodyText = bodyLines.join("\n") || slideTitle;
		const elements: SlideElement[] = [
			{
				id: randomId("el"),
				type: "text",
				role: "title",
				text: slideTitle,
				x: 64,
				y: 44,
				width: 1152,
				height: 68,
				fontSize: 36,
				fontWeight: "bold",
				align: "left",
			},
			{
				id: randomId("el"),
				type: "text",
				role: "body",
				text: bodyText,
				x: 64,
				y: 136,
				width: 1152,
				height: 480,
				fontSize: 21,
				bullets: bodyLines.length > 1,
			},
		];
		slides.push({
			id: randomId("sld"),
			title: slideTitle,
			layout: "content",
			notes: `${slideTitle}. ${bodyLines.slice(0, 4).join(". ")}`,
			elements,
		});
	}

	return slides;
}
