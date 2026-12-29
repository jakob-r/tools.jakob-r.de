export type Tool = {
	slug: string;
	title: string;
	description: string;
	tags: string[];
	thumbnail: string;
};

/** Metadata only. Never import tool implementations here. */
export const tools: Tool[] = [
	{
		slug: 'markshift',
		title: 'Markshift',
		description: 'Convert between Markdown, HTML and rich text. Edit either side and the other follows.',
		tags: ['markdown', 'html', 'rich text', 'converter'],
		thumbnail: '/tools/markshift.svg'
	},
	{
		slug: 'base64-encoder-decoder',
		title: 'Base64 Encoder / Decoder',
		description: 'Encode and decode Base64. Edit either side, share via the URL hash, open decoded links.',
		tags: ['base64', 'encode', 'decode', 'binary'],
		thumbnail: '/tools/base64-encoder-decoder.svg'
	},
	{
		slug: 'json-diff',
		title: 'JSON Diff',
		description: 'Compare two JSON documents by structure. Ignore order or capitalization and search both sides at once.',
		tags: ['json', 'diff', 'compare'],
		thumbnail: '/tools/json-diff.svg'
	},
	{
		slug: 'gpx-cleaner',
		title: 'GPX Cleaner',
		description: 'One-click cleanup for GPS tracks: removes spikes, pause drift and the drive home. Compare before and after.',
		tags: ['gpx', 'gps', 'track', 'fitness'],
		thumbnail: '/tools/gpx-cleaner.svg'
	},
	{
		slug: 'driveway-planner',
		title: 'Driveway Planner',
		description: 'Find a drivable path for your car on a property plan, K-turns included, and get the area the driveway needs.',
		tags: ['driveway', 'car', 'turning circle', 'planning'],
		thumbnail: '/tools/driveway-planner.svg'
	},
	{
		slug: 'video-cutter',
		title: 'Video Cutter',
		description: 'Shrink videos to 1080p, 4K or a target file size, cut losslessly at keyframes, swap audio and subtitle tracks, crop and rotate.',
		tags: ['video', 'ffmpeg', 'compress', 'cut', 'mp4'],
		thumbnail: '/tools/video-cutter.svg'
	},
	{
		slug: 'measurement-tool',
		title: 'Measurement Tool',
		description: 'Measure distances, paths, areas and angles and count things on photos, scans and PDFs. Set a scale, correct for tilt, export the annotated image.',
		tags: ['measure', 'ruler', 'scale', 'angle', 'area', 'count', 'perspective'],
		thumbnail: '/tools/measurement-tool.svg'
	}
];
