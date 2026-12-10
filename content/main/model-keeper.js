// model-keeper.js (MAIN world, document_start, after bard-host.js)
// Keeps a chat on Sonnet 4.6 (one of the extra models, extra-models.js), which the server moves to
// Sonnet 5.5 after its first reply (issue #129; Opus 4.5 and Haiku 4.5 are left alone).
//
// Merged experience: the move happens when a follow-up turn starts, unless the turn comes with the
// chat's thinking or effort setting (the values it already has are enough). So those are added to
// every follow-up send, from what the chat's StreamTimeline last showed.
//
// Legacy accounts (free plans, /completion): the conversation is stored as Sonnet 5.5 right after
// the first reply, so the page shows and sends that, though the server still answers on the model a
// request names. So the chats the page last sent on Sonnet 4.6 are remembered (localStorage) and
// their model is put back in the conversation GETs the page reads. A send on another model (the
// user picked one) forgets the chat.
(function () {
	'use strict';

	const log = createLogger('ModelKeeper');

	const KEPT_MODELS = new Set(['claude-sonnet-4-6']);

	// ======== merged experience ========

	const chats = new Map(); // conversation id -> { model, thinking, effort }, as last seen on its stream

	QolBardHost.observe(function trackModelAndSettings(event, ctx) {
		const conversation = event.update?.conversation;
		if (!conversation || !ctx.conversationId) return;
		const chat = chats.get(ctx.conversationId) ?? {};
		if (conversation.model?.identifier) chat.model = conversation.model.identifier;
		if (conversation.settings?.thinking_mode_token) chat.thinking = conversation.settings.thinking_mode_token;
		if (conversation.settings?.effort_level_token) chat.effort = conversation.settings.effort_level_token;
		chats.set(ctx.conversationId, chat);
	}, { label: 'model-keeper' });

	QolBardHost.onSend(function keepModelOnSend(send, ctx) {
		const chat = chats.get(ctx.conversationId);
		// A send with a model is the one that creates the chat: nothing to keep yet.
		if (send.model?.identifier || !chat || !KEPT_MODELS.has(chat.model)) return false;
		if (!chat.thinking && !chat.effort) {
			log.warn(`no settings known for ${ctx.conversationId}: it may leave ${chat.model}`);
			return false;
		}
		// The page's own values win, if it ever sends some here.
		const settings = ((send.settings_update ??= {}).settings ??= {});
		if (chat.thinking) settings.thinking_mode_token ??= chat.thinking;
		if (chat.effort) settings.effort_level_token ??= chat.effort;
		log(`added the settings of ${ctx.conversationId} to its send, to keep it on ${chat.model}`);
		return true;
	}, { label: 'model-keeper' });

	// ======== legacy accounts ========

	const LEGACY_KEY = 'claude_qol_kept_models'; // { conversation id: model }, oldest first
	const LEGACY_MAX = 200;

	function readKept() {
		try {
			return JSON.parse(localStorage.getItem(LEGACY_KEY)) || {};
		} catch (e) {
			return {};
		}
	}

	// model: the kept model the page just sent this chat on, or null to forget the chat.
	function setKept(conversationId, model) {
		const kept = readKept();
		if ((kept[conversationId] ?? null) === model) return;
		delete kept[conversationId];
		if (model) kept[conversationId] = model;
		const entries = Object.entries(kept).slice(-LEGACY_MAX);
		try {
			localStorage.setItem(LEGACY_KEY, JSON.stringify(Object.fromEntries(entries)));
		} catch (e) { /* storage unavailable: the chat is not kept */ }
	}

	// Not awaited by the send: the page reads the conversation back only after the reply.
	async function noteLegacySend(conversationId, init) {
		try {
			const model = (await ClaudeExtNet.readJsonRequestBody(init))?.model;
			if (model) setKept(conversationId, KEPT_MODELS.has(model) ? model : null);
		} catch (e) {
			log.warn('could not read a completion request:', e);
		}
	}

	async function withKeptModel(response, model) {
		if (!response.ok) return response;
		try {
			const data = await response.clone().json();
			if (!data?.model || data.model === model) return response;
			data.model = model;
			return ClaudeExtNet.jsonResponse(response, data);
		} catch (e) {
			log.warn(`could not put ${model} back on a conversation:`, e);
			return response;
		}
	}

	const previousFetch = window.fetch;
	window.fetch = function (input, init) {
		const url = ClaudeExtNet.getFetchUrl(input);
		const conversationId = url.includes('/chat_conversations/') ? ClaudeExtNet.getApiIds(url).conversationId : null;
		if (conversationId) {
			const method = ClaudeExtNet.getFetchMethod(input, init);
			// A string or bytes body only: reading a stream body would consume it.
			const readable = typeof init?.body === 'string' || init?.body instanceof ArrayBuffer || ArrayBuffer.isView(init?.body);
			if (method === 'POST' && readable && ClaudeExtNet.isCompletionUrl(url, { retry: true })) {
				noteLegacySend(conversationId, init);
			} else if (method === 'GET' && new URL(url).pathname.endsWith(`/chat_conversations/${conversationId}`)) {
				const model = readKept()[conversationId];
				if (model) return previousFetch.apply(this, arguments).then(response => withKeptModel(response, model));
			}
		}
		return previousFetch.apply(this, arguments);
	};
})();
