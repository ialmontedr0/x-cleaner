/*
 * CleanMyPosts — cleanmyposts-x-delete-posts
 *
 * Generated from the app's own delete engine; do not edit by hand.
 * https://github.com/thorstenalpers/CleanMyPosts
 *
 * Open your profile’s posts, sign in, press F12, paste this into the Console and press Enter.
 * It deletes for as long as it finds anything, and deletion cannot be undone.
 * Close the tab to stop it.
 */
(function() {
	// ====================================================================
	//  CONFIG — edit this before pasting. Everything below is the engine.
	// ====================================================================
	const CONFIG = {
		// DRY-RUN: counts and highlights matches without deleting anything.
		// Set to true first, review the count, then set to false to delete.
		dryRun: false,

		// Stop after deleting this many posts (Infinity = no limit).
		maxPosts: Infinity,

		// 1) WORD FILTERS (case-insensitive; match against the post text):
		// matchWords      — delete ONLY posts containing any of these substrings.
		// matchWordsRegex — same, but each entry is a RegExp pattern, e.g. "AI|crypto".
		// excludeWords    — NEVER delete posts containing any of these substrings.
		matchWords: [""],
		matchWordsRegex: [],
		excludeWords: [],

		// 2) DATE RANGE (YYYY-MM-DD, empty = no bound). Based on post time.
		fromDate: "",
		toDate: "",

		// 3) POST TYPE:
		// onlyMedia   — delete only posts with a photo or video.
		// onlyReplies — delete only replies (best-effort, see buildPostPredicate).
		// skipPinned  — keep the pinned post.
		onlyMedia: false,
		onlyReplies: false,
		skipPinned: true,

		// 4) SPEED: milliseconds between actions.
		waitAfterDeleteMs: 7000,  // ~1 delete every 7s
		waitBetweenRetryMs: 500
	};
	//#region src/lib/engine/dom.ts
	function delay(ms) {
		return new Promise((resolve) => setTimeout(resolve, ms));
	}
	/** True for an element that is rendered, laid out, and not disabled. */
	function isVisible(el) {
		if (!el) return false;
		const htmlEl = el;
		if ("disabled" in htmlEl && htmlEl.disabled) return false;
		return htmlEl.offsetParent !== null || htmlEl.getClientRects().length > 0;
	}
	/** Polls `check` until it returns a truthy value or `maxWaitMs` elapses. */
	async function waitFor(check, options = {}) {
		const { maxWaitMs = 5e3, intervalMs = 200, onTick } = options;
		const start = Date.now();
		while (true) {
			const result = check();
			if (result) return result;
			if (Date.now() - start >= maxWaitMs) return void 0;
			onTick?.();
			await delay(intervalMs);
		}
	}
	/** `waitFor` with a `window.scrollBy` side effect — the common "load more by scrolling" pattern. */
	function waitForByScrolling(check, scrollBy = 500, options = {}) {
		return waitFor(check, {
			...options,
			onTick: () => window.scrollBy(0, scrollBy)
		});
	}
	var cursorEl = null;
	var rippleEl = null;
	/**
	* The pointer the user watches while the app clicks.
	*
	* A broom, drawn as inline SVG rather than loaded as an image: no asset means no
	* `web_accessible_resources` entry in the extension and nothing for a store review to ask
	* about, and it stays sharp at any zoom. `pointer-events:none` keeps it out of the way of the
	* clicks it reports.
	*/
	var SVG_NS = "http://www.w3.org/2000/svg";
	/**
	* Black, and legible on a black page.
	*
	* Both platforms have a dark mode, where black on its own is a hole in the screen. The white
	* head and the halo in `ensureCursor` are what make it a shape there — a drop-shadow rather
	* than a second set of SVG nodes, so it costs the compositor one filter and the DOM nothing.
	*/
	var CURSOR_INK = "#000";
	/**
	* Built node by node rather than from a string of markup.
	*
	* YouTube ships `require-trusted-types-for 'script'`, and under that policy any assignment to
	* `innerHTML` throws — which took the whole run down before the first item was deleted, with
	* "This document requires 'TrustedHTML' assignment" as the only clue.
	*/
	/**
	* Lucide's `broom`, as path data.
	*
	* The paths rather than the component: this draws into a foreign document with no Svelte and
	* no bundler around it. Kept in step with the package by hand, which is the price of the
	* engine being able to run anywhere — `@lucide/svelte` is where they came from and where a
	* corrected version would come from.
	*
	* The head is the one closed path and is the one that gets filled.
	*/
	var BROOM_PATHS = [
		"M13.5 10.5 22 2",
		"M14.734 13.841a2 2 0 00-.314-2.42L12.58 9.58a2 2 0 00-2.421-.314l-7.657 4.461A1 1 0 002.3 15.3l6.403 6.403a1 1 0 001.571-.204z",
		"m5 18 2-2",
		"m7.699 10.7 5.602 5.601"
	];
	function buildCursorSvg() {
		const svg = document.createElementNS(SVG_NS, "svg");
		svg.setAttribute("width", "32");
		svg.setAttribute("height", "32");
		svg.setAttribute("viewBox", "0 0 24 24");
		svg.setAttribute("fill", "none");
		svg.setAttribute("stroke", CURSOR_INK);
		svg.setAttribute("stroke-width", "2");
		svg.setAttribute("stroke-linecap", "round");
		svg.setAttribute("stroke-linejoin", "round");
		for (const d of BROOM_PATHS) {
			const path = document.createElementNS(SVG_NS, "path");
			path.setAttribute("d", d);
			if (d.endsWith("z")) path.setAttribute("fill", "#fff");
			svg.append(path);
		}
		return svg;
	}
	function ensureCursor() {
		if (cursorEl && document.body.contains(cursorEl)) return cursorEl;
		cursorEl = document.createElement("div");
		cursorEl.append(buildCursorSvg());
		cursorEl.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;line-height:0;opacity:1;transform:translate(-11px,-21px);transition:left .2s ease,top .2s ease,opacity .3s ease;filter:drop-shadow(0 0 2px rgba(255,255,255,.95)) drop-shadow(0 1px 3px rgba(0,0,0,.4));";
		document.body.appendChild(cursorEl);
		return cursorEl;
	}
	/** Lives as long as the cursor does, for the same reason: one node, not one per click. */
	function ensureRipple() {
		if (rippleEl && document.body.contains(rippleEl)) return rippleEl;
		rippleEl = document.createElement("div");
		rippleEl.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;opacity:0;width:20px;height:20px;margin:-10px 0 0 -10px;border:3px solid #000;border-radius:50%;background:rgba(0,0,0,.18);box-shadow:0 0 0 1px rgba(255,255,255,.9);";
		document.body.appendChild(rippleEl);
		return rippleEl;
	}
	/** Briefly outlines an element so the user can see which item (post, video, …) is being deleted. */
	function highlightElement(el, durationMs = 1500) {
		const prevOutline = el.style.outline;
		const prevOffset = el.style.outlineOffset;
		const prevBackground = el.style.backgroundColor;
		el.style.outline = "3px solid #ff3b30";
		el.style.outlineOffset = "-3px";
		el.style.backgroundColor = "rgba(255,59,48,.08)";
		setTimeout(() => {
			if (!document.contains(el)) return;
			el.style.outline = prevOutline;
			el.style.outlineOffset = prevOffset;
			el.style.backgroundColor = prevBackground;
		}, durationMs);
	}
	/** Clicks `el` after moving a visible pointer marker + ripple to its centre, so the user can follow the automation. */
	function clickWithCursor(el, options = {}) {
		const rect = el.getBoundingClientRect();
		const x = rect.left + rect.width / 2;
		const y = rect.top + rect.height / 2;
		const cursor = ensureCursor();
		cursor.style.left = `${x}px`;
		cursor.style.top = `${y}px`;
		const ripple = ensureRipple();
		ripple.style.transition = "none";
		ripple.style.left = `${x}px`;
		ripple.style.top = `${y}px`;
		ripple.style.transform = "scale(1)";
		ripple.style.opacity = "1";
		requestAnimationFrame(() => {
			ripple.style.transition = "transform .4s ease,opacity .4s ease";
			ripple.style.transform = "scale(2.4)";
			ripple.style.opacity = "0";
		});
		if (options.pointerSequence) dispatchRealClick(el, x, y);
		else el.click();
	}
	/**
	* The whole sequence a mouse produces, ending in `click`.
	*
	* `el.click()` alone fires one event and nothing else, which YouTube's view-model menu
	* entries ignore — they commit on `pointerup`. Reserved for those: on a toggle, the extra
	* `pointerdown` counts as a second activation and closes what the click just opened.
	*/
	function dispatchRealClick(el, x, y) {
		const base = {
			bubbles: true,
			cancelable: true,
			composed: true,
			clientX: x,
			clientY: y
		};
		const pointer = {
			...base,
			pointerId: 1,
			pointerType: "mouse",
			isPrimary: true
		};
		el.dispatchEvent(new PointerEvent("pointerover", pointer));
		el.dispatchEvent(new PointerEvent("pointerenter", pointer));
		el.dispatchEvent(new MouseEvent("mouseover", base));
		el.dispatchEvent(new PointerEvent("pointerdown", {
			...pointer,
			button: 0,
			buttons: 1
		}));
		el.dispatchEvent(new MouseEvent("mousedown", {
			...base,
			button: 0,
			buttons: 1
		}));
		el.dispatchEvent(new PointerEvent("pointerup", {
			...pointer,
			button: 0,
			buttons: 0
		}));
		el.dispatchEvent(new MouseEvent("mouseup", {
			...base,
			button: 0,
			buttons: 0
		}));
		el.click();
	}
	var transport = null;
	/**
	* The one way out of the page.
	*
	* Inside the app that is the WebView2 bridge. Outside it — a standalone script pasted into a
	* browser console, which is how somebody without Windows uses this — there is no bridge, and
	* a run that reported nothing would look like a run that did nothing. The console is the only
	* surface left there, so it gets the same lines.
	*/
	function post(message) {
		if (transport) {
			transport(message);
			return;
		}
		const bridge = window.chrome?.webview;
		if (bridge) {
			bridge.postMessage(message);
			return;
		}
		if (message.type === "log") console.log(`[CleanMyPosts] ${message.message}`);
		else if (message.type === "progress") console.log(`[CleanMyPosts] ${message.deletedCount} removed`);
		else if (message.type === "error") console.error(`[CleanMyPosts] ${message.message}`);
	}
	function postLog(level, message) {
		post({
			type: "log",
			level,
			message
		});
	}
	/**
	* Detail for when something goes wrong in a way the normal lines cannot explain — which
	* entries a menu offered, what a page answered with. Sent regardless; the host drops it
	* unless the user turned diagnostics up, so the decision lives in one place rather than in
	* every call site.
	*/
	function postDebug(message) {
		post({
			type: "log",
			level: "debug",
			message
		});
	}
	/** As much markup as is worth carrying through a log line. */
	var MARKUP_LIMIT = 4e3;
	/**
	* The markup a selector failed against.
	*
	* A selector that finds nothing is the one failure this app cannot reason about from the
	* outside: the log says "nothing found" and the page that would explain it is gone by the
	* time anyone reads the line. This carries the element itself — trimmed, because a YouTube
	* container runs to hundreds of kilobytes and a log is not an archive.
	*
	* Only ever at `debug` level, and the host drops that unless the user asked for it: this is
	* the one place where a platform page's own content can reach the log.
	*/
	function postMarkup(what, element) {
		if (!element) {
			postDebug(`${what}: nothing on the page to show.`);
			return;
		}
		const html = element.outerHTML;
		postDebug(`${what}:\n${html.length > MARKUP_LIMIT ? `${html.slice(0, MARKUP_LIMIT)}… (+${html.length - MARKUP_LIMIT} chars)` : html}`);
	}
	function postProgress(requestId, deletedCount, message) {
		post({
			type: "progress",
			requestId,
			deletedCount,
			message
		});
	}
	//#endregion
	//#region src/lib/engine/config.ts
	/**
	* Everything the engine looks for, in one editable place.
	*
	* The selectors that carry a `data-testid` are the same in every language; the ones that
	* carry a label or a menu word are not, and neither are the regional variants of a platform
	* that ship a different DOM altogether. Those are the reason this object exists: the host
	* evaluates the user's own script against `window.__cmp.config` before a run, so a wording
	* this app has never seen can be added without a new release.
	*
	* It is a plain mutable object on purpose. A patch is one assignment or one `push`, which is
	* something a user — or the assistant writing it for them — can get right in one line.
	*/
	/**
	* "Delete", in every language the app offers, as a lower-cased substring.
	*
	* Spread into each field that needs it rather than shared by reference: a patch is one
	* `push`, and a shared array would have that push land on three unrelated menus at once.
	*/
	var DELETE_WORDS = [
		"delete",
		"löschen",
		"supprimer",
		"eliminar",
		"borrar",
		"elimina",
		"excluir",
		"verwijderen",
		"usuń",
		"удалить",
		"削除",
		"删除",
		"حذف",
		"हटाएं",
		"sil"
	];
	var siteConfig = {
		autoConsent: true,
		x: {
			profileLink: "a[data-testid=\"AppTabBar_Profile_Link\"]",
			accountSwitcher: "[data-testid=\"SideNav_AccountSwitcher_Button\"]",
			signedOut: "[data-testid=\"loginButton\"], [data-testid=\"signupButton\"], [data-testid=\"LoginForm_Login_Button\"]",
			caret: "div[data-testid='primaryColumn'] section button[data-testid='caret']",
			articleCaret: "button[data-testid=\"caret\"], button[aria-label=\"More\"]",
			article: "article",
			menu: "[role=\"menu\"]",
			menuItem: "[role=\"menuitem\"]",
			deleteMenuText: [...DELETE_WORDS],
			confirm: "button[data-testid='confirmationSheetConfirm']",
			unretweet: "button[data-testid=\"unretweet\"]",
			unretweetConfirm: "div[role=\"menuitem\"][data-testid=\"unretweetConfirm\"]",
			unlike: "button[data-testid=\"unlike\"]",
			unfollow: "button[data-testid$=\"-unfollow\"]"
		},
		youtube: {
			signedIn: [
				"button#avatar-btn img[src]",
				"yt-img-shadow#avatar img[src]",
				"div[role=\"listitem\"]",
				"button[aria-label^=\"Delete activity item\"]",
				"[data-activity-collection-name]",
				"ytd-playlist-video-renderer",
				"yt-lockup-view-model"
			].join(", "),
			signedOut: "ytd-button-renderer a[href*=\"accounts.google.com\"], a[href*=\"ServiceLogin\"]",
			deleteActivity: "div[role=\"listitem\"] button[aria-label], div[jscontroller] button[aria-label]",
			deleteActivityText: [...DELETE_WORDS],
			closeDialog: "button[aria-label=\"Close this dialog\"]",
			confirmButton: "div[role=\"button\"]",
			confirmLabel: "span",
			confirmDeleteText: [...DELETE_WORDS],
			loadMore: "button[jsname], div[role=\"button\"][jsname], button[jsaction]",
			loadMoreText: [
				"show more",
				"load more",
				"mehr anzeigen",
				"afficher plus",
				"mostrar más",
				"mostra altro",
				"mostrar mais",
				"meer weergeven",
				"pokaż więcej",
				"показать больше",
				"もっと見る",
				"显示更多",
				"عرض المزيد",
				"और दिखाएं",
				"daha fazla göster"
			],
			emptyScope: "[role=\"main\"], c-wiz",
			emptyText: [
				"no activity",
				"keine aktivität",
				"aucune activité",
				"sin actividad",
				"ninguna actividad",
				"nessuna attività",
				"nenhuma atividade",
				"geen activiteit",
				"brak aktywności",
				"нет действий",
				"アクティビティはありません",
				"没有活动",
				"لا يوجد نشاط",
				"कोई गतिविधि नहीं",
				"etkinlik yok"
			],
			waits: {
				stepMs: 1500,
				searchMs: 1e3,
				maxFailures: 3
			}
		}
	};
	/** True if `text` contains any of `patterns`, comparing lower-cased. */
	function matchesAny(text, patterns) {
		const lower = text.toLowerCase();
		return patterns.some((pattern) => lower.includes(pattern.toLowerCase()));
	}
	//#endregion
	//#region src/lib/engine/x/posts.ts
	/**
	* The ⌄ on a post the signed-in user actually wrote.
	*
	* Taking the first caret on the page was wrong on a timeline that holds anything but plain
	* posts: a repost renders the *original* author's post, caret and all, and that menu has no
	* "Delete" in it — it has "Report post" and "Block". Opening it was at best a dead end and at
	* worst one click away from an action against someone else.
	*
	* A post counts as the user's when it links to their profile and carries no repost marker,
	* which is the same test `replies.ts` has always applied.
	*/
	function findOwnPostCaret(userName, predicate = null, skipMarked = false) {
		if (!userName) {
			postLog("warning", "No handle for the signed-in account; not touching any post menu.");
			return null;
		}
		for (const article of document.querySelectorAll(siteConfig.x.article)) {
			if (skipMarked && article.dataset.cmpScanned) continue;
			const byUser = article.querySelector(`a[href^="/${userName}"]`) !== null;
			const reposted = article.querySelector(siteConfig.x.unretweet) !== null;
			if (!byUser || reposted) continue;
			if (predicate && !predicate(article)) continue;
			const caret = article.querySelector("button[data-testid=\"caret\"]");
			if (caret) return caret;
		}
		return null;
	}
	async function tryClickDeleteMenuItem() {
		for (const ms of [
			100,
			200,
			300,
			500,
			500,
			500,
			500,
			500,
			1e3,
			1e3
		]) {
			await delay(ms);
			const menu = document.querySelector(siteConfig.x.menu);
			if (!menu || menu.style.display === "none") continue;
			const items = [...menu.querySelectorAll(siteConfig.x.menuItem)];
			for (const item of items) {
				const span = item.querySelector("span");
				if (span && matchesAny(span.textContent ?? "", siteConfig.x.deleteMenuText)) {
					clickWithCursor(span);
					return true;
				}
			}
			if (items.length > 0) {
				const red = items.filter((item) => {
					const span = item.querySelector("span");
					return span ? isDestructiveRed(getComputedStyle(span).color) : false;
				});
				if (red.length === 1) {
					const span = red[0]?.querySelector("span");
					if (span) {
						postLog("warning", `No known wording for "delete" in this menu; taking the only red entry: "${(span.textContent ?? "").trim()}"`);
						clickWithCursor(span);
						return true;
					}
				}
				postDebug(`Menu entries offered: ${items.map((i) => (i.textContent ?? "").trim()).join(" | ")}`);
				postMarkup("The post menu with no delete entry", menu);
			}
		}
		return false;
	}
	function isDestructiveRed(color) {
		const [r, g, b] = color.match(/\d+/g)?.map(Number) ?? [];
		return r !== void 0 && g !== void 0 && b !== void 0 && r > 180 && g < 100 && b < 100;
	}
	async function confirmDelete() {
		for (const ms of [
			100,
			200,
			300,
			500,
			500,
			500,
			500,
			500,
			1e3,
			1e3
		]) {
			await delay(ms);
			const confirmBtn = document.querySelector(siteConfig.x.confirm);
			if (isVisible(confirmBtn)) {
				clickWithCursor(confirmBtn);
				return true;
			}
		}
		return false;
	}
	async function clickDeleteOnPost(article, waitBetweenRetryDeleteAttempts) {
		const caret = article.querySelector("button[data-testid=\"caret\"]");
		if (!caret) return false;
		highlightElement(article ?? caret);
		clickWithCursor(caret);
		await delay(waitBetweenRetryDeleteAttempts);
		if (!await tryClickDeleteMenuItem()) return false;
		return confirmDelete();
	}
	var postsAction = {
		isEmpty() {
			return document.querySelector(siteConfig.x.article) === null;
		},
		async run(params) {
			let deletedCount = 0;
			let scannedCount = 0;
			let failures = 0;
			const maxFailures = 1;
			const predicate = params.predicate ?? null;
			const dryRun = !!params.dryRun;
			const maxPosts = params.maxPosts ?? Infinity;
			while (failures < maxFailures && deletedCount < maxPosts) {
				let caret = null;
				await waitForByScrolling(() => {
					caret = findOwnPostCaret(params.userName ?? "", predicate, true);
					return caret !== null;
				}, 400, {
					maxWaitMs: 3e3,
					intervalMs: 200
				});
				if (!caret) {
					failures++;
					const prevScroll = window.scrollY;
					window.scrollTo(0, 0);
					await delay(400);
					if (window.scrollY === prevScroll) {
						postLog("info", "No scroll change; assuming no more posts.");
						break;
					}
					continue;
				}
				const article = caret.closest("article");
				if (article) article.dataset.cmpScanned = "1";
				highlightElement(article ?? caret);
				if (dryRun) {
					scannedCount++;
					postLog("info", `[dry-run] Would delete: ${(article?.querySelector("[data-testid=\"tweetText\"]")?.textContent ?? "").slice(0, 60)}…`);
					await delay(params.waitAfterDelete ?? 500);
					continue;
				}
				if (await clickDeleteOnPost(article ?? caret, params.waitBetweenRetryDeleteAttempts)) {
					deletedCount++;
					postProgress(params.requestId, deletedCount);
					failures = 0;
					await delay(params.waitAfterDelete);
				} else {
					failures++;
					await delay(300);
				}
			}
			return dryRun ? scannedCount : deletedCount;
		}
	};
	//#endregion
	//#region dist/.standalone-entries/cleanmyposts-x-delete-posts.js
	function buildPostPredicate(filters) {
		const lower = (s) => (s ?? "").toLowerCase();
		const matchWords = (filters.matchWords ?? []).map(lower);
		const matchWordsRegex = filters.matchWordsRegex ?? [];
		const excludeWords = (filters.excludeWords ?? []).map(lower);
		const from = filters.fromDate ? Date.parse(filters.fromDate) : null;
		const to = filters.toDate ? Date.parse(`${filters.toDate}T23:59:59`) : null;
		const pinnedRe = /pinned|fijad|épingl|angeheftet|fissat|fixad|vastgezet|przypięt|закреплен|已置顶|置頂|مثبت|पिन/i;
		const replyRe = /replying to|responding to|respondiendo a|respondió a|repondu à|répondre à|antwortet an|rispondendo a|respondendo a|reageer|odpowiada|отвечает|回覆|回复|يرد على|जवाब दे/i;
		return (article) => {
			if (filters.skipPinned && pinnedRe.test(article.textContent ?? "")) return false;
			const text = article.querySelector("[data-testid=\"tweetText\"]")?.textContent ?? "";
			const hasWordMatch = matchWords.some((w) => lower(text).includes(w));
			const hasRegexMatch = matchWordsRegex.some((re) => new RegExp(re, "i").test(text));
			if ((matchWords.length > 0 || matchWordsRegex.length > 0) && !hasWordMatch && !hasRegexMatch) return false;
			if (excludeWords.some((w) => lower(text).includes(w))) return false;
			if (from !== null || to !== null) {
				const timeEl = article.querySelector("time[datetime]");
				const ts = timeEl ? Date.parse(timeEl.getAttribute("datetime")) : null;
				if (ts !== null) {
					if (from !== null && ts < from) return false;
					if (to !== null && ts > to) return false;
				}
			}
			if (filters.onlyMedia) {
				const hasMedia = article.querySelector("[data-testid=\"tweetPhoto\"], [data-testid=\"videoPlayer\"], [data-testid=\"tweetVideo\"]") !== null;
				if (!hasMedia) return false;
			}
			if (filters.onlyReplies) {
				const ctx = article.querySelector("[data-testid=\"socialContext\"]");
				if (!ctx || !replyRe.test(ctx.textContent ?? "")) return false;
			}
			return true;
		};
	}
	function describeFilters(filters) {
		const parts = [];
		if (filters.dryRun) parts.push("DRY-RUN");
		if (filters.matchWords?.length) parts.push(`matchWords=[${filters.matchWords.join(", ")}]`);
		if (filters.matchWordsRegex?.length) parts.push(`matchWordsRegex=[${filters.matchWordsRegex.join(", ")}]`);
		if (filters.excludeWords?.length) parts.push(`excludeWords=[${filters.excludeWords.join(", ")}]`);
		if (filters.fromDate) parts.push(`from ${filters.fromDate}`);
		if (filters.toDate) parts.push(`to ${filters.toDate}`);
		if (filters.onlyMedia) parts.push("only media");
		if (filters.onlyReplies) parts.push("only replies");
		if (filters.skipPinned) parts.push("skip pinned");
		if (parts.length === 0) parts.push("all own posts");
		return parts.join(" | ");
	}
	function resolveSignedInUserName() {
		const link = document.querySelector(siteConfig.x.profileLink);
		const href = link?.getAttribute("href");
		if (href) {
			const match = href.match(/^\/([^\/?#]+)/);
			if (match) return decodeURIComponent(match[1]);
		}
		const switcher = document.querySelector(siteConfig.x.accountSwitcher);
		if (switcher) {
			const label = switcher.getAttribute("aria-label") ?? switcher.textContent ?? "";
			const match = label.match(/@([A-Za-z0-9_]+)/);
			if (match) return match[1];
		}
		return "";
	}
	(async () => {
		const waitAfterDelete = CONFIG.waitAfterDeleteMs;
		const waitBetweenRetryDeleteAttempts = CONFIG.waitBetweenRetryMs;
		const action = postsAction;
		const userName = resolveSignedInUserName();
		console.log("[CleanMyPosts] Run this on your profile’s posts. Nothing else on the page is touched.");
		if (!userName) {
			console.error("[CleanMyPosts] Could not determine your X handle (@…). Make sure you are signed in and viewing your own profile.");
			return;
		}
		postLog("info", `Active filters: ${describeFilters(CONFIG)}`);
		try {
			const deleted = await action.run({
				requestId: "standalone",
				waitAfterDelete,
				waitBetweenRetryDeleteAttempts,
				userName,
				predicate: buildPostPredicate(CONFIG),
				dryRun: CONFIG.dryRun,
				maxPosts: CONFIG.maxPosts
			});
			console.log(`[CleanMyPosts] ${CONFIG.dryRun ? "Dry-run" : "Finished"} — ${deleted} ${CONFIG.dryRun ? "candidates" : "removed"}.`);
		} catch (error) {
			console.error("[CleanMyPosts] Stopped:", error);
		}
	})();
	//#endregion
})();
