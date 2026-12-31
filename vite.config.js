import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";
import { readFileSync } from "node:fs";

// GITHUB_PAGES=1 builds a plain static site (dist/) for GitHub Pages instead of the
// Cloudflare worker bundle. That build also:
//  - leaves out the original site's analytics tag,
//  - adds a Content Security Policy: the game only ever loads its own files and makes no
//    requests anywhere else, so the page is locked to its own origin (nothing injected
//    could load code from, or send anything to, another site), and no referrer is sent.
const CSP = [
	"default-src 'self'",
	"script-src 'self'",
	"style-src 'self' 'unsafe-inline'", // the HUD sets inline style attributes
	"img-src 'self' data: blob:",
	"media-src 'self' data: blob:",
	"font-src 'self' data:",
	"connect-src 'self'",
	"worker-src 'self' blob:",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'none'",
].join("; ");
const pages = {
	name: "pages-static",
	transformIndexHtml: (html) => html
		.replace(/<script async src="https:\/\/www\.googletagmanager\.com[^]*?<\/script>\s*<script>[^]*?<\/script>/, "")
		.replace(/<head>/, `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`),
};

// three's renderer.compileAsync() works for 8 ms, then waits for the next animation frame
// (CompileScheduler, `const _compileYieldInterval = 8` in build/three.webgpu.js). That keeps a
// running game smooth, but behind the loading screen it leaves about half the main thread
// idle: raising it to 24 ms there makes the shader compile ~0.6 s shorter, see issue #149.
// The constant is module-private and the class isn't exported, so this reads the budget from
// `globalThis.__vgpCompileYieldMs` instead (src/main.js sets it only while a loading screen
// is up, or the menu warm-up runs; unset = three's own 8 ms). Fails dev and build loudly if
// a three upgrade moved the code, so the speed-up is never silently lost.
const THREE_WEBGPU = /[\\/]node_modules[\\/]three[\\/]build[\\/]three\.webgpu\.js$/;
const COMPILE_YIELD = "performance.now() - this.lastYieldTime >= _compileYieldInterval;";
const compileYield = {
	name: "compile-yield-budget",
	enforce: "pre",
	transform(code, id) {
		if (!THREE_WEBGPU.test(id.split("?")[0])) return null;
		if (!code.includes(COMPILE_YIELD)) {
			const version = JSON.parse(readFileSync(new URL("./node_modules/three/package.json", import.meta.url), "utf8")).version;
			this.error(`compile-yield-budget (vite.config.js, issue #149): three ${version} no longer contains "${COMPILE_YIELD}" in build/three.webgpu.js. The loading screen's shader compile would be ~0.6 s slower. Update the plugin to the new CompileScheduler code, or remove it.`);
		}
		// (the marker lets src/main.js warn if this plugin isn't active: a three build it doesn't see)
		return code.replace(COMPILE_YIELD, "performance.now() - this.lastYieldTime >= (globalThis.__vgpCompileYieldMs ?? _compileYieldInterval);") + "\nglobalThis.__vgpCompileYieldPatched = true;\n";
	},
};

export default defineConfig({
	plugins: process.env.GITHUB_PAGES ? [compileYield, pages] : [compileYield, cloudflare()],
	// three is served unbundled in dev so that the plugin above sees its source (the pre-bundle
	// would skip it); the production build already runs every plugin
	optimizeDeps: { exclude: ["three"] },
	build: {
		rolldownOptions: {
			output: {
				// three.js in a chunk of its own: it rarely changes, so after a game update the
				// browser keeps its cached copy and only fetches the (much smaller) game code. Not
				// the glTF loader: only ?car=glb loads it (src/carAsset.js), so it stays a lazy chunk
				codeSplitting: { groups: [{
					name: "three",
					test: (id) => /[\\/]node_modules[\\/](\.pnpm[\\/])?three/.test(id) && !/[\\/]loaders[\\/]GLTFLoader\.js$/.test(id),
				}] },
			},
		},
	},
});
