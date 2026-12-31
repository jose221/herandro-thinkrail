export type TtsLanguage = "es" | "en";
export type TtsQuantization = "q8" | "int8" | "fp16" | "fp32";

export interface TtsModelSpec {
	id: string;
	name: string;
	org: string;
	hfUrl: string;
	hfRepo: string;
	requiresHfToken?: boolean;
	languages: TtsLanguage[];
	multilingualNote: string;
	quantization: TtsQuantization;
	diskMb: number;
	avgRamMb: number;
	minRamGb: number;
	recommendedRamGb: number;
	prefersGpu: boolean;
	speakers: string[];
	speakerLabels?: Record<string, string>;
	license: string;
	installCommand: string;
	supportsLocalServer: boolean;
}

export const TTS_CATALOG: readonly TtsModelSpec[] = [
	{
		id: "phonon-40m-es",
		name: "Phonon 40M (ES)",
		org: "Gradium",
		hfUrl: "https://huggingface.co/gradium/phonon-40m-es",
		hfRepo: "gradium/phonon-40m-es",
		languages: ["es"],
		multilingualNote: "Spanish dedicated (24 kHz)",
		quantization: "q8",
		diskMb: 75,
		avgRamMb: 280,
		minRamGb: 4,
		recommendedRamGb: 8,
		prefersGpu: false,
		speakers: ["Ximena", "Regina", "Lalo", "Aldo", "Noa", "Lucía-Sol", "Marcos", "Iker"],
		speakerLabels: {
			Ximena: "Ximena (ES-MX · F)",
			Regina: "Regina (ES-MX · F)",
			Lalo: "Lalo (ES-MX · M)",
			Aldo: "Aldo (ES-MX · M)",
			Noa: "Noa (ES-ES · F)",
			"Lucía-Sol": "Lucía-Sol (ES-ES · F)",
			Marcos: "Marcos (ES-ES · M)",
			Iker: "Iker (ES-ES · M)",
		},
		license: "CC BY-NC 4.0",
		installCommand: "uvx ptts --model hf://gradium/phonon-40m-es --lang es --quant q8",
		supportsLocalServer: true,
	},
	{
		id: "phonon-40m-multi",
		name: "Phonon 40M Multilingual",
		org: "Gradium",
		hfUrl: "https://huggingface.co/gradium/phonon-40m-multilingual",
		hfRepo: "gradium/phonon-40m-multilingual",
		languages: ["es", "en"],
		multilingualNote: "ES, EN, FR, DE, PT (24 kHz)",
		quantization: "q8",
		diskMb: 90,
		avgRamMb: 320,
		minRamGb: 4,
		recommendedRamGb: 8,
		prefersGpu: false,
		speakers: [
			"Ximena",
			"Regina",
			"Lalo",
			"Aldo",
			"Noa",
			"Lucía-Sol",
			"Marcos",
			"Iker",
			"Zoey",
			"Harper",
			"Easton",
			"Micah",
		],
		speakerLabels: {
			Ximena: "Ximena (ES-MX · F)",
			Regina: "Regina (ES-MX · F)",
			Lalo: "Lalo (ES-MX · M)",
			Aldo: "Aldo (ES-MX · M)",
			Noa: "Noa (ES-ES · F)",
			"Lucía-Sol": "Lucía-Sol (ES-ES · F)",
			Marcos: "Marcos (ES-ES · M)",
			Iker: "Iker (ES-ES · M)",
			Zoey: "Zoey (EN-US · F)",
			Harper: "Harper (EN-US · F)",
			Easton: "Easton (EN-US · M)",
			Micah: "Micah (EN-US · M)",
		},
		license: "CC BY-NC 4.0",
		installCommand: "uvx ptts --model hf://gradium/phonon-40m-multilingual --quant q8",
		supportsLocalServer: true,
	},
	{
		id: "supertonic-3",
		name: "Supertonic 3",
		org: "Supertone",
		hfUrl: "https://huggingface.co/Supertone/supertonic-3",
		hfRepo: "Supertone/supertonic-3",
		languages: ["es", "en"],
		multilingualNote: "31 languages · ONNX CPU-first",
		quantization: "int8",
		diskMb: 210,
		avgRamMb: 420,
		minRamGb: 4,
		recommendedRamGb: 8,
		prefersGpu: false,
		speakers: ["M1", "M2", "M3", "M4", "M5", "F1", "F2", "F3", "F4", "F5"],
		speakerLabels: {
			M1: "M1 (Multi · M)",
			M2: "M2 (Multi · M)",
			M3: "M3 (Multi · M)",
			M4: "M4 (Multi · M)",
			M5: "M5 (Multi · M)",
			F1: "F1 (Multi · F)",
			F2: "F2 (Multi · F)",
			F3: "F3 (Multi · F)",
			F4: "F4 (Multi · F)",
			F5: "F5 (Multi · F)",
		},
		license: "Open Weights",
		installCommand: "hf download Supertone/supertonic-3",
		supportsLocalServer: true,
	},
	{
		id: "pocket-tts",
		name: "Pocket TTS",
		org: "Kyutai Labs",
		hfUrl: "https://huggingface.co/kyutai/pocket-tts",
		hfRepo: "kyutai/pocket-tts",
		requiresHfToken: true,
		languages: ["en"],
		multilingualNote: "English · zero-shot cloning",
		quantization: "q8",
		diskMb: 240,
		avgRamMb: 550,
		minRamGb: 4,
		recommendedRamGb: 8,
		prefersGpu: false,
		speakers: ["alba", "marius", "javert", "jean", "fantine"],
		license: "Open Weights",
		installCommand: "uvx pocket-tts serve",
		supportsLocalServer: true,
	},
	{
		id: "omnivoice",
		name: "OmniVoice",
		org: "k2-fsa",
		hfUrl: "https://huggingface.co/k2-fsa/OmniVoice",
		hfRepo: "k2-fsa/OmniVoice",
		languages: ["es", "en"],
		multilingualNote: "600+ languages · emotion & pause tokens",
		quantization: "fp16",
		diskMb: 850,
		avgRamMb: 1800,
		minRamGb: 8,
		recommendedRamGb: 16,
		prefersGpu: true,
		speakers: ["default", "expressive", "calm", "narrator"],
		license: "Apache-2.0",
		installCommand: "hf download k2-fsa/OmniVoice",
		supportsLocalServer: true,
	},
];
