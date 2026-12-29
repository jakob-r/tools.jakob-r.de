# IDEA

This website is a collection of random helpful tools and mini apps that only run on the browser and don't need backend.

The landing page shows

- a small introduction
- a gallery grid of the available tools
- a search function
- every tool has a thumbnail, short title and description, and possible tags
- Let the user know that data never leaves the browser.

Principles:

- Every tool lives in a separate page and if the components are loaded, the user should not need to load unneeded components from the whole page.
- Every tool should be as simple and lightweight as possible.

Design:

- friendly, slightly colorful but still professional and minimal.
- we use the space of the screen wisely
- we give the user hints where it's really needed, adding small info icons
- all UI should follow the same conventions and not surprise the user
- Tools are desktop use first unless stated otherwise

## Tools

### Markshift

- Converts between Markdown, HTML and rich text
- Two panes: Input and Output
- Layout: User can choose between horizontal or vertical split
- Light syntax highlighting for Markdown and HTML that also shows errors.
- The data will always stay in sync between the two panes, no matter where I modify it.
- Copy to clipboard button for the output.

### Base64 Encoder / Decoder

- Converts plain text or binary data into an ASCII-safe Base64 string, and reverses the process to decode Base64 strings back to their original text or binary representation.
- Two panes: Input and Output: Only horizontal split
- If I paste a link that has a base64 encoded string, it will be decoded automatically; I can modify the data and the link will update automatically.
- The data will always stay in sync between the two panes, no matter where I modify it.
- Copy to clipboard button for the output.
- If it's a URL with base64 encoded data, also always show a link that opens in a new tab.
- Base64 of compressed text (e.g. JSON → pako deflate → Base64) is detected and decompressed when that looks more plausible than the raw bytes; editing re-compresses with the same method.

### JSON Formatter, Validator

- Parses unformatted, minified, or broken JSON strings to validate syntax and pretty-print the structure with uniform indentation.
- two panes: Input and Output
- Layout: User can choose between horizontal or vertical split
- Light syntax highlighting for JSON that also shows errors.
- Option to load and save JSON files from the local file system.
- Option to paste and copy JSON data from the clipboard.
- Export can be minified or pretty-printed.

### JSON Diff

Compares two JSON documents by structure, not by text lines, and shows the differences.

#### Input and layout

- Two panes: Left and Right, both editable; the diff updates while typing
- User can choose between horizontal or vertical split
- Load from the local file system, paste from the clipboard, or drag & drop a file onto a pane
- JSON is automatically beautified
- Syntax errors are shown with line and column; common near-JSON (comments, trailing commas, NDJSON) is accepted, with a note about what was repaired
- Swap sides, and clear one or both panes

#### Comparison options

The options only change what counts as a difference. They never change the data itself.

- Ignore key order in objects (on by default)
- Ignore order in arrays
- Match array items by a key field (e.g. `id`), so a moved or edited object is compared with its counterpart; the field is suggested automatically
- Ignore capitalization in values, and separately in keys; keys that collide after ignoring case are flagged
- Ignore leading, trailing and repeated whitespace in strings
- Treat `null`, empty values and missing keys as equal
- Treat numbers and booleans written as strings as equal (`"1"` = `1`, `"true"` = `true`)
- Numeric tolerance (e.g. `0.1 + 0.2` = `0.3`)
- Treat equal points in time in different formats or time zones as equal
- Ignore paths, typically volatile fields like `updatedAt` or `requestId`: click a key to ignore it, or enter a pattern (e.g. `items[*].etag`)

#### Search

- One search field filters both sides at once to the matching keys, values or paths, keeping their parents so the context stays visible
- Both sides stay aligned: a match on one side also shows its counterpart
- Plain text, case-sensitive or regular expression; limit to keys or values
- Number of matches, and jump to the next or previous one

#### Reading the result

- Aligned side by side view with synchronized scrolling
- Added, removed, changed, moved and type change are marked by color and symbol
- Changed characters are highlighted inside long strings
- Summary with the number of differences per kind; click a kind to show only that one
- "Only differences" view that collapses unchanged parts; objects and arrays can be folded
- Next / previous difference buttons with keyboard shortcuts
- Clear message when both sides are equal, naming the options that made them equal
- Copy the path or the value of any node
- Option to sort the JSON by key recursively

#### Export

- Copy or save the differences as a readable report (Markdown)
- Copy or save a JSON Patch (RFC 6902) that turns Left into Right
- Save either side, pretty-printed or minified

#### Convenience

- Decode JSON that is nested inside a string, so it is compared by structure too
- Large files (several MB) stay responsive; the comparison runs in the background
- Comparison options are remembered for the next visit
- Example data on the start page

### GPX Cleaner

#### 1. Product Overview

The **GPX Cleaner** is a web-based, automated utility designed to repair and optimize GPS track files. It utilizes a "one-click" pipeline powered by intelligent algorithms rather than manual threshold sliders. Users can instantly compare their original raw data against the cleaned track via a synchronized dual-pane interface, with the ability to override automated decisions before export.

#### 2. User Interface & Experience (UX)

##### 2.1 Core Layout

* **Top Bar:** File upload (Drag & Drop), Export button, and global stats comparison (Original vs. Cleaned: Distance, Time, Elevation, Point Count).
* **Mobile:** the panes stack vertically (original above cleaned), and the bottom panel stacks its controls above the chart.
* **Main Stage (Split View):**
* **Left Pane:** Original Track (Red/Orange styling, showing all messy data and spikes).
* **Right Pane:** Cleaned Track (Blue/Green styling).
* *Interaction:* Panning and zooming in one pane automatically synchronizes the other. Hovering over a point in one map highlights the corresponding point in the other.


* **Bottom Panel (Timeline & Overrides):**
* **Profile Selector:** Auto-detected activity profile (with a dropdown to change it manually).
* **Toggle Switches:** Simple on/off switches for each cleaning phase (e.g., "Remove Spikes", "Clean Pauses", "Auto-Crop End").
* **Interactive Elevation/Speed Chart:** A timeline scrubber allowing the user to visually inspect the data and manually adjust the "End of Activity" crop marker if the algorithm misjudged the car ride home.

---

#### 3. Data Processing Pipeline

When a file is uploaded, the system executes the following steps sequentially.

##### Step 1: Pre-Processing & Provisional Truncation

Before identifying the activity, the system must filter out obvious "transit" data (driving away with the GPS still on), otherwise, a 100 km/h drive will skew the data and misclassify a walking track as a cycling track.

* **Algorithm:** Change-Point Detection (CPD).
* **Logic:** Scans the final 20% of the track for an abrupt, sustained step-change in average speed (e.g., jumping from a baseline of 5 km/h to a sustained >40 km/h with no drop-offs).
* **Action:** Provisionally marks the track end at the step-change timestamp.

##### Step 2: Auto-Profiling (Decision Tree)

Using the provisionally truncated track, the system calculates the **Median Moving Speed**, **95th Percentile Speed ($V_{95}$)**, and **Elevation Variance** to determine the baseline physical limits.

| Auto-Detected Profile | Decision Tree Logic | Processing Characteristics applied later |
| --- | --- | --- |
| **Walk / Hike** | $V_{95} < 7$ km/h | Very sensitive to pause-drift. High tolerance for low speeds. Acceleration limits set to human walking limits. |
| **Run** | $7 \le V_{95} < 16$ km/h | Lower pause tolerance (runners stop less). Moderate acceleration limits. |
| **Mountain Bike (MTB)** | $16 \le V_{95} < 26$ km/h OR (High Elevation Variance + V95 < 35) | Expects rapid speed changes and tight switchbacks (RDP simplification must be gentle to preserve corners). |
| **Road Bike** | $V_{95} \ge 26$ km/h | Very high speed limits. Low tolerance for sharp angles (spikes are easier to detect). |

##### Step 3: The One-Click Cleaning Algorithms

With the profile selected, the system runs the data through four algorithmic filters.

##### A. GPS Spike Removal (Angle/Acceleration Filter)

* **Problem:** Multipath errors where a point jumps 200m away and immediately back.
* **Solution:** Calculates the angle between $P_{i-1} \to P_i$ and $P_i \to P_{i+1}$. If the angle is highly acute (e.g., $< 30^\circ$, forming a sharp "V") **AND** the required acceleration to reach $P_i$ exceeds the physical limits of the selected Activity Profile, $P_i$ is flagged for deletion.

##### B. Pause Drift Cleaning (DBSCAN Clustering)

* **Problem:** Recording stationary movement (lunch breaks, stoplights) creates "scribbles" that add phantom distance.
* **Solution:** Density-Based Spatial Clustering of Applications with Noise (DBSCAN).
* **Logic:** The algorithm looks for clusters where points remain within a small spatial radius ($r = 15$ meters) for a minimum dwell time ($t = 120$ seconds).
* **Action:** All points within this temporal/spatial cluster are deleted and replaced by a single centroid point. The timestamps of the entry and exit are preserved so total elapsed time remains correct, but moving time and distance are fixed.

##### C. Track Simplification (Ramer-Douglas-Peucker)

* **Problem:** Over-sampled straight lines making the file size unnecessarily large.
* **Solution:** RDP Algorithm.
* **Logic:** Removes points that deviate less than $\epsilon$ (epsilon) from the straight line between two anchor points.
* **Profile tuning:** $\epsilon$ is set to 2 meters for walking (preserving micro-curves) and 5 meters for road cycling (smoothing out road jitter).

#### 4. Manual Overrides (User Control)

Despite the one-click automation, users must retain control. They can:

1. **Change the Activity Profile:** If "Run" was detected but the user was on an "MTB" on a slow, steep climb, changing the dropdown instantly re-runs the pipeline with MTB thresholds.
2. **Toggle Pipeline Stages:** The user can uncheck "Clean Pauses" if they actually *want* to see their movement around a campsite.
3. **Adjust the Crop Markers:** On the bottom elevation/speed timeline chart, a red vertical marker shows where the "Forgot to stop" truncation occurred. The user can drag this marker left or right to fine-tune exactly where they got into the car.

#### 5. Output & File Integrity

* **GPX Tag Preservation:** The exporter must faithfully preserve all non-location data, including `<time>`, `<ele>` (elevation), and `<extensions>` (Heart Rate, Cadence, Power, Temperature).
* **Single Segment Preference:** Rather than splitting the GPX into multiple `<trkseg>` blocks (which breaks platforms like Strava), the cleaned file exports as a single continuous segment. Pauses are handled simply by a large timestamp gap between two points, which modern fitness platforms interpret correctly as a pause.


### Driveway Planner

A tool to plan the dimensions of the driveway of a house.

1. User uploads a plan of the property, the plan will be shown in a draggable canvas.
2. User can specify the scale of the plan by entering it manually or using a ruler.
3. The user draws a polygon which specifies the area in which the driveway can be built.
4. The user specifies the car dimensions but can also select from a list of popular car dimensions. (The list should include Tesla Model Y, VW ID.3, etc.) We need length and width (including mirrors), wheel distances and max steering angle
5. The user specifies a buffer distance around the car dimensions.
6. The user defines start and end points, including directions of the driveway
7. The planer automatically finds a path from start to end point
8. The main spline will be the middle of the front axle, the secondary spline will be the middle of the rear axle.
9. The tool draws the pathway as the area that is covered by the car during the drive from start to end point.

- The tool should allow import of SVG, PNG, PDF (pixelation is fine), JPG, etc for the property plan.
- The tool should allow export as SVG and PNG.
- The main spline should be editable by the user after the initial path is found. If the spline results in a invalid path, the path will be marked as such.
- There is a play button that shows the movements of the car during the drive from start to end point.
- We can have multiple layers of start and end points
- We can select the layers that contribute to the union of the final pathway.
- Ideally the tool can also figure out K-Turn or 3-Point Turn, if needed.

### Video Cutter

- Using ffmpeg.wasm in the background
- Main usage: Recode video without edits to a specific profiles (1080p, 4K, etc.)
- User can define target file size
- User can go to lossless edit mode (cut at keyframes, swap audiotracks, manage subtitles etc.)
- In lossy edit mode user can crop, rotate, resize, etc.
- It is always explained what certain cryptic encoder settings do.

### Measurement Tool

- I can upload images with a wide support of file formats (JPG, PNG, SVG, PDF, etc.)
- Tools to count units
- Tool to define scale
- Tool to paint a square or circle to correct aspect ratio, and tilt
- Ruler to measure and annotate distances
- Ruler to measure and annotate angles
- Draw areas (rectangle/square, ellipse/circle, polygon) and show their area and perimeter, true to form on the corrected plane
- Paths: a distance can run through several points
- Totals of all lengths and areas
- Save the work (with the image) and pick up the last session after a reload
- Export the annotated image
