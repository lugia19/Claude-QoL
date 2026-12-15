// extension-settings.js
// "Extension settings" (top-right, every page): the UI language, shared with every extension using
// common/i18n (see i18n-core.js) and applied on the reload after saving, "Load whole conversations"
// (content/main/full-load.js), "Show project names in chat titles" (content/main/project-prefix.js),
// "Show tool images full size" (content/isolated/tool-images.js), the up/down arrows on your
// messages (content/isolated/navigation.js), which sidebar links to show
// (content/isolated/sidebar-items.js), and the debug-log viewer. Opened from the gear; the toolbar
// icon's popup (popup/popup.js) shows the same settings through this file.
(function () {
	'use strict';

	// Settings applied on page load. The MAIN-world ones (full-load.js, project-prefix.js) act on the
	// first snapshot or request, long before this document_idle script exists, so they read the org's
	// mirror (org-mirror.js), kept current here on every page, on cross-tab changes and on save.
	// tool-images.js is ISOLATED and reads its setting directly: no mirror.
	const TOGGLES = [
		{ setting: SETTINGS_KEYS.FULL_LOAD.ENABLED, mirror: 'full_load', label: 'settings.full_load', hint: 'settings.full_load_hint' },
		{ setting: SETTINGS_KEYS.PROJECT_PREFIX.ENABLED, mirror: 'project_prefix', label: 'settings.project_prefix', hint: 'settings.project_prefix_hint' },
		{ setting: SETTINGS_KEYS.TOOL_IMAGES.ENABLED, label: 'settings.tool_images', hint: 'settings.tool_images_hint' },
		{ setting: SETTINGS_KEYS.NAVIGATION.MESSAGE_ARROWS, label: 'settings.message_arrows', hint: 'settings.message_arrows_hint' },
	];

	async function writeMirror(toggle, value) {
		if (toggle.mirror) writeOrgMirror(toggle.mirror, !!(value ?? await settingsRegistry.get(toggle.setting)));
	}

	const GEAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		<circle cx="12" cy="12" r="3"/>
		<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
	</svg>`;

	function addToggle(parent, labelKey, hintKey, checked) {
		const toggle = createClaudeToggle(localize(labelKey), checked, null);
		toggle.container.style.marginTop = '16px';
		parent.appendChild(toggle.container);
		addHint(parent, hintKey);
		return toggle;
	}

	function addHint(parent, hintKey, spacing = 'mt-1') {
		const hint = document.createElement('p');
		hint.className = `text-text-500 text-xs ${spacing}`;
		hint.textContent = localize(hintKey);
		parent.appendChild(hint);
	}

	// ======== Reading and saving (shared by the gear's modal and the toolbar popup) ========

	// The current values, plus the sidebar's nav links (sidebar-items.js) and any hidden link that isn't
	// there right now (another layout, or a link claude.ai dropped), so it can always be shown again.
	async function readSettings() {
		const hidden = await settingsRegistry.get(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS);
		const sidebar = listSidebarItems();
		for (const key of hidden) {
			if (!sidebar.some(item => item.key === key)) sidebar.push({ key, label: key });
		}
		return {
			language: getLanguageOverride(),
			toggles: await Promise.all(TOGGLES.map(async t => ({ key: t.setting.key, value: !!await settingsRegistry.get(t.setting) }))),
			sidebar: sidebar.map(item => ({ ...item, shown: !hidden.includes(item.key) })),
		};
	}

	// Saves what differs from the stored values: { language, toggles: { key: bool }, hiddenSidebar: [key] }.
	// True if anything changed. Everything here applies when the page loads, so the caller reloads then.
	async function applySettings({ language, toggles = {}, hiddenSidebar = null }) {
		let changed = false;
		if (typeof language === 'string' && language !== getLanguageOverride()) {
			setLanguageOverride(language);
			changed = true;
		}
		for (const t of TOGGLES) {
			const next = toggles[t.setting.key];
			if (typeof next !== 'boolean' || next === !!await settingsRegistry.get(t.setting)) continue;
			await settingsRegistry.set(t.setting, next);
			await writeMirror(t, next);
			changed = true;
		}
		if (Array.isArray(hiddenSidebar)) {
			const before = await settingsRegistry.get(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS);
			if ([...hiddenSidebar].sort().join() !== [...before].sort().join()) {
				await settingsRegistry.set(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS, hiddenSidebar);
				changed = true;
			}
		}
		return changed;
	}

	// Everything the popup (popup/popup.js) shows, labels included in this page's UI language.
	async function describeForPopup() {
		const values = await readSettings();
		return {
			...values,
			labels: {
				title: localize('shared.extension_settings'),
				language: localize('lang.label'),
				sidebar: localize('settings.sidebar_items'),
				sidebarHint: localize('settings.sidebar_items_hint'),
				save: localize('settings.save_reload'),
				logs: localize('shared.view_debug_logs'),
				kofi: localize('shared.notif.kofi_alt'),
			},
			languages: [
				{ value: '', label: localize('shared.lang_auto') },
				...I18N_LOCALES.map(l => ({ value: l, label: LANGUAGE_NATIVE_NAMES[l] })),
			],
			toggles: values.toggles.map((toggle, i) => ({ ...toggle, label: localize(TOGGLES[i].label), hint: localize(TOGGLES[i].hint) })),
			locale: currentLocale(),
		};
	}

	// ======== The gear's modal ========

	// The open settings modal, so a second click doesn't stack another one.
	let openModal = null;

	async function showSettingsModal() {
		if (openModal?.isVisible) return;
		const values = await readSettings();

		const general = document.createElement('div');
		const label = document.createElement('label');
		label.className = CLAUDE_CLASSES.LABEL;
		label.textContent = localize('lang.label');
		general.appendChild(label);

		const select = createLanguageSelect();
		general.appendChild(select);

		const display = document.createElement('div');
		display.className = 'border-t border-border-300 mt-4';
		const toggleInputs = TOGGLES.map((t, i) => addToggle(display, t.label, t.hint, values.toggles[i].value).input);
		general.appendChild(display);

		const logsButton = createClaudeButton(localize('shared.view_debug_logs'), 'secondary', openDebugLogs);
		logsButton.style.marginTop = '16px';
		general.appendChild(logsButton);

		// The developer's Ko-fi (common/ui/cards.js has the link and image). No focus ring: the modal can
		// open with focus landing on it.
		const kofi = document.createElement('a');
		kofi.href = KOFI_URL;
		kofi.target = '_blank';
		kofi.rel = 'noopener';
		Object.assign(kofi.style, { display: 'block', marginTop: '16px', width: 'fit-content', outline: 'none' });
		const kofiImage = document.createElement('img');
		kofiImage.src = chrome.runtime.getURL(CARD_ASSETS.kofi);
		kofiImage.alt = localize('shared.notif.kofi_alt');
		kofiImage.width = 580;
		kofiImage.height = 146;
		Object.assign(kofiImage.style, { width: '180px', height: 'auto', border: '0' });
		kofi.appendChild(kofiImage);
		general.appendChild(kofi);

		// The sidebar links get a column of their own, when there are any. Applied live by
		// sidebar-items.js once saved.
		let content = general;
		let sidebarInputs = [];
		if (values.sidebar.length) {
			const section = document.createElement('div');
			const sidebarLabel = document.createElement('label');
			sidebarLabel.className = CLAUDE_CLASSES.LABEL;
			sidebarLabel.textContent = localize('settings.sidebar_items');
			section.appendChild(sidebarLabel);
			addHint(section, 'settings.sidebar_items_hint', 'mb-2');
			const list = document.createElement('div');
			list.className = 'flex flex-col gap-2';
			sidebarInputs = values.sidebar.map(item => {
				const toggle = createClaudeToggle(item.label, item.shown, null);
				list.appendChild(toggle.container);
				return { key: item.key, input: toggle.input };
			});
			section.appendChild(list);

			const columns = createModalColumns();
			columns.left.appendChild(general);
			columns.right.appendChild(section);
			content = columns.container;
		}

		const modal = new ClaudeModal(localize('shared.extension_settings'), content);
		openModal = modal;
		if (values.sidebar.length) widenModal(modal);
		modal.addCancel();
		modal.addConfirm(localize('settings.save_reload'), async () => {
			const changed = await applySettings({
				language: select.value,
				toggles: Object.fromEntries(TOGGLES.map((t, i) => [t.setting.key, toggleInputs[i].checked])),
				hiddenSidebar: sidebarInputs.filter(({ input }) => !input.checked).map(({ key }) => key),
			});
			if (changed) location.reload();
		});
		modal.show();
	}

	function initialize() {
		// Keep the shared account locale cache fresh (common/i18n/i18n-core.js). From this ISOLATED-only
		// file rather than a helper both worlds load, so a refresh costs one request, not two.
		refreshAccountLocale();

		for (const t of TOGGLES) {
			writeMirror(t);
			settingsRegistry.onChange(t.setting, (value) => writeMirror(t, value));
		}

		ButtonBar.register({
			buttonClass: 'extension-settings-button',
			createFn: () => createClaudeButton(GEAR_SVG, 'icon', showSettingsModal),
			tooltip: localize('shared.extension_settings'),
			forceDisplayOnMobile: true,
			pages: ['chat', 'home', 'codeHome', 'codeChat', 'project'],
		});

		// The toolbar popup (popup/popup.js) reads and saves through this page: the settings live in
		// claude.ai-origin storage, which an extension page can't open. Only this extension's own pages
		// can message it (chrome.runtime).
		chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
			if (sender.id !== chrome.runtime.id) return false;
			if (message?.type === 'QOL_SETTINGS_GET') {
				describeForPopup().then(sendResponse, error => sendResponse({ error: String(error) }));
				return true;
			}
			if (message?.type === 'QOL_SETTINGS_SAVE') {
				applySettings(message.values ?? {}).then(changed => {
					sendResponse({ changed });
					if (changed) setTimeout(() => location.reload(), 50);
				}, error => sendResponse({ error: String(error) }));
				return true;
			}
			return false;
		});
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initialize);
	} else {
		initialize();
	}
})();
