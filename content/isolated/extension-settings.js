// extension-settings.js
// "Extension settings" (top-right, every page): the UI language, shared with every extension using
// common/i18n (see i18n-core.js) and applied on the reload after saving, "Load whole conversations"
// (content/main/full-load.js), "Show project names in chat titles" (content/main/project-prefix.js),
// "Show tool images full size" (content/isolated/tool-images.js), which sidebar links to show
// (content/isolated/sidebar-items.js), and the debug-log viewer.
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
		const hint = document.createElement('p');
		hint.className = 'text-text-500 text-xs mt-1';
		hint.textContent = localize(hintKey);
		parent.appendChild(hint);
		return toggle;
	}

	// One switch per nav link in the sidebar (sidebar-items.js), plus any hidden one that isn't there
	// right now (another layout, or a link claude.ai dropped), so it can always be shown again. Applied
	// live by sidebar-items.js: no reload needed. Null when there's nothing to offer.
	async function buildSidebarSection() {
		const before = await settingsRegistry.get(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS);
		const hidden = Array.isArray(before) ? before : [];
		const items = listSidebarItems();
		for (const key of hidden) {
			if (!items.some(item => item.key === key)) items.push({ key, label: key });
		}
		if (!items.length) return null;

		const section = document.createElement('div');
		const label = document.createElement('label');
		label.className = CLAUDE_CLASSES.LABEL;
		label.textContent = localize('settings.sidebar_items');
		section.appendChild(label);
		const hint = document.createElement('p');
		hint.className = 'text-text-500 text-xs mb-2';
		hint.textContent = localize('settings.sidebar_items_hint');
		section.appendChild(hint);

		const list = document.createElement('div');
		list.className = 'flex flex-col gap-2';
		const inputs = items.map(item => {
			const toggle = createClaudeToggle(item.label, !hidden.includes(item.key), null);
			list.appendChild(toggle.container);
			return { key: item.key, input: toggle.input };
		});
		section.appendChild(list);

		return {
			element: section,
			async save() {
				const next = inputs.filter(({ input }) => !input.checked).map(({ key }) => key);
				if (next.length === hidden.length && next.every(key => hidden.includes(key))) return;
				await settingsRegistry.set(SETTINGS_KEYS.SIDEBAR.HIDDEN_ITEMS, next);
			},
		};
	}

	async function showSettingsModal() {
		const current = getLanguageOverride();
		const toggles = await Promise.all(TOGGLES.map(async t => ({ t, before: await settingsRegistry.get(t.setting) })));

		const general = document.createElement('div');
		general.style.flex = '1 1 280px';
		const label = document.createElement('label');
		label.className = CLAUDE_CLASSES.LABEL;
		label.textContent = localize('lang.label');
		general.appendChild(label);

		const select = createLanguageSelect();
		general.appendChild(select);

		const display = document.createElement('div');
		display.className = 'border-t border-border-300 mt-4';
		for (const row of toggles) {
			row.input = addToggle(display, row.t.label, row.t.hint, row.before).input;
		}
		general.appendChild(display);

		const logsButton = createClaudeButton(localize('shared.view_debug_logs'), 'secondary', openDebugLogs);
		logsButton.style.marginTop = '16px';
		general.appendChild(logsButton);

		// Two columns that wrap into one on a narrow screen (phones): the general settings, then the
		// sidebar links.
		const content = document.createElement('div');
		content.style.display = 'flex';
		content.style.flexWrap = 'wrap';
		content.style.gap = '16px 32px';
		content.style.alignItems = 'flex-start';
		content.appendChild(general);
		const sidebar = await buildSidebarSection();
		if (sidebar) {
			sidebar.element.style.flex = '1 1 180px';
			content.appendChild(sidebar.element);
		}

		const modal = new ClaudeModal(localize('shared.extension_settings'), content);
		if (sidebar) modal.modal.style.maxWidth = '720px';
		modal.addCancel();
		modal.addConfirm(localize('common.save'), async () => {
			const value = select.value;
			setLanguageOverride(value);
			let changed = value !== current;
			for (const { t, before, input } of toggles) {
				const checked = input.checked;
				if (checked === before) continue;
				await settingsRegistry.set(t.setting, checked);
				await writeMirror(t, checked);
				changed = true;
			}
			await sidebar?.save();
			// Everything here is applied when the page loads, so reload for it to show.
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
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initialize);
	} else {
		initialize();
	}
})();
