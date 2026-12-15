// token-counter.js
// Top-right button that shows roughly how many tokens the chat on screen holds, split into the user's
// messages, Claude's replies, tool use and attached files. Same estimate as the fork dialog
// (forking.js): about 4 characters per token, over the text ClaudeConversation.extractMessageText
// returns plus the text of attached files.
(function () {
	'use strict';
	const log = createLogger('TokenCounter');

	const CHARS_PER_TOKEN = 4;
	const toTokens = (chars) => Math.ceil(chars / CHARS_PER_TOKEN);
	const TOOL_TYPES = new Set(['tool_use', 'tool_result']);

	// The branch on screen, without phantom (forked-in) messages: a fork carries that history as the
	// chatlog file on its first message, which is counted with the files.
	async function getShownBranch() {
		const conversationId = getConversationId();
		if (!conversationId) throw new Error('Not in a conversation');
		const conversation = new ClaudeConversation(getOrgId(), conversationId);
		const data = await conversation.getData();
		const leafId = qolJumpedLeaf(conversationId) ?? data.current_leaf_message_uuid;
		return conversation.getMessagesTo(leafId);
	}

	// Characters per bucket. Images, PDFs and other files with no extracted text can't be measured,
	// so they're only counted.
	function countChars(messages) {
		const chars = { human: 0, assistant: 0, tools: 0, files: 0 };
		let uncountedFiles = 0;

		for (const msg of messages) {
			for (const item of msg.content || []) {
				const length = ClaudeConversation.extractMessageText({ content: [item] }).length;
				if (TOOL_TYPES.has(item.type)) chars.tools += length;
				else if (msg.sender === 'human') chars.human += length;
				else chars.assistant += length;
			}
			for (const file of msg.files) {
				if (file instanceof ClaudeAttachment) chars.files += file.extracted_content?.length || 0;
				else uncountedFiles++;
			}
		}

		return { chars, uncountedFiles };
	}

	function createRow(label, tokens) {
		// Layout as inline styles: claude.ai's CSS only has the utility classes it uses itself.
		const row = document.createElement('div');
		Object.assign(row.style, { display: 'flex', justifyContent: 'space-between', gap: '1rem', padding: '0.25rem 0' });
		const name = document.createElement('span');
		name.className = 'text-text-200';
		name.textContent = label;
		const value = document.createElement('span');
		value.className = 'text-text-100';
		value.style.fontVariantNumeric = 'tabular-nums';
		value.textContent = localize('tokens.approx', { n: fmtNum(tokens) });
		row.append(name, value);
		return row;
	}

	function buildContent(messages) {
		const { chars, uncountedFiles } = countChars(messages);
		const totalChars = chars.human + chars.assistant + chars.tools + chars.files;

		const content = document.createElement('div');
		content.className = 'space-y-3';

		const total = document.createElement('div');
		total.className = 'font-semibold text-text-100';
		Object.assign(total.style, { fontSize: '1.5rem', lineHeight: '2rem' });
		total.textContent = localize('tokens.total', { n: fmtNum(toTokens(totalChars)) });
		content.appendChild(total);

		const count = document.createElement('div');
		count.className = 'text-sm text-text-300';
		count.textContent = messages.length === 1
			? localize('tokens.message_count_one')
			: localize('tokens.message_count', { n: fmtNum(messages.length) });
		content.appendChild(count);

		const breakdown = document.createElement('div');
		breakdown.className = 'border-t border-b border-border-300 py-2';
		breakdown.append(
			createRow(localize('tokens.your_messages'), toTokens(chars.human)),
			createRow(localize('tokens.claude_replies'), toTokens(chars.assistant)),
			createRow(localize('tokens.tool_use'), toTokens(chars.tools)),
			createRow(localize('tokens.attached_files'), toTokens(chars.files)),
		);
		content.appendChild(breakdown);

		if (uncountedFiles > 0) {
			const uncounted = document.createElement('div');
			uncounted.className = 'text-sm text-text-300';
			uncounted.textContent = uncountedFiles === 1
				? localize('tokens.not_counted_one')
				: localize('tokens.not_counted', { n: fmtNum(uncountedFiles) });
			content.appendChild(uncounted);
		}

		const note = document.createElement('p');
		note.className = 'text-sm text-text-400';
		note.textContent = localize('tokens.note');
		content.appendChild(note);

		return content;
	}

	async function showTokenModal() {
		const loadingModal = createLoadingModal(localize('tokens.counting'));
		loadingModal.show();

		let messages;
		try {
			messages = await getShownBranch();
		} catch (error) {
			log.error('Failed to load the conversation:', error);
			loadingModal.destroy();
			showClaudeAlert(localize('common.error'), localize('tokens.load_failed'));
			return;
		}
		loadingModal.destroy();

		const modal = new ClaudeModal(localize('tokens.title'), buildContent(messages));
		modal.addCancel(localize('common.close'));
		modal.show();
	}

	// A stack of coins with one more, the same size, dropping onto it: tilted, leaning back over the stack,
	// its lower edge just touching the top coin
	// (the outlines meet without crossing).
	function createTokenButton() {
		const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
			<ellipse cx="10" cy="14.6" rx="6" ry="2.2"></ellipse>
			<path d="M4 14.6v3a6 2.2 0 0 0 12 0v-3"></path>
			<path d="M4 17.6v3a6 2.2 0 0 0 12 0v-3"></path>
			<g transform="translate(11.44 4.75) rotate(35)">
				<ellipse rx="6" ry="2.2"></ellipse>
				<path d="M-6 0v3a6 2.2 0 0 0 12 0V0"></path>
			</g>
		</svg>`;
		return createClaudeButton(svgContent, 'icon', () => showTokenModal());
	}

	function initialize() {
		ButtonBar.register({
			buttonClass: 'token-counter-button',
			createFn: createTokenButton,
			tooltip: localize('tokens.title'),
			pages: ['chat'],
		});
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initialize);
	} else {
		initialize();
	}
})();
