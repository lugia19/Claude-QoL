// edit-files.js
(function () {
	'use strict';
	const log = createLogger('EditFiles');

	//#region Constants and State

	let pendingEditData = null;

	// True from the moment the advanced edit button is clicked until the session ends,
	// so a second click can't start a competing edit.
	let editSessionActive = false;

	// Working message for the current edit session
	let editMessage = null;
	// Map DOM elements to file instances for tracking
	const fileElementMap = new Map(); // HTMLElement -> ClaudeFile|ClaudeCodeExecutionFile|ClaudeAttachment
	//#endregion

	//#region Edit Button Interception
	function createAdvancedEditButton() {
		const svgContent = `
            <div class="flex items-center justify-center" style="width: 20px; height: 20px;">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" fill="none" viewBox="0 0 24 24" class="shrink-0" aria-hidden="true" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" style="color: currentColor;">
                    <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h9"/>
                    <polyline points="13 2 13 7 18 7"/>
                    <path d="M18.5 8.5a1.5 1.5 0 0 0-2.12 0L10 14.88V18h3.12l6.38-6.38a1.5 1.5 0 0 0 0-2.12z"/>
                </svg>
            </div>
        `;

		const btn = createClaudeButton(svgContent, 'icon-message', onAdvancedEditClick);
		btn.type = 'button';
		btn.setAttribute('data-state', 'closed');
		btn.setAttribute('aria-label', localize('edit.advanced_edit'));
		createClaudeTooltip(btn, localize('edit.advanced_edit'), true);
		return btn;
	}

	async function onAdvancedEditClick(e) {
		e.preventDefault();
		e.stopPropagation();

		if (editSessionActive) return;
		editSessionActive = true;

		// The user message whose toolbar holds the button: user rows are keyed by their own uuid
		// (data-turn-key, see message-ui.js).
		const uuid = resolveUserMessageUuid(e.currentTarget);

		// Fetching the conversation takes a moment; the modal both tells the user
		// something is happening and blocks a second click on the button.
		const loadingModal = createLoadingModal(localize('edit.loading_message'));
		loadingModal.show();

		try {
			const orgId = getOrgId();
			const conversationId = getConversationId();
			const conversation = new ClaudeConversation(orgId, conversationId);
			const messages = await conversation.getMessages(false);

			const existingMessage = messages.find(m => m.uuid === uuid);
			if (!existingMessage) {
				showClaudeAlert(localize('common.error'), localize('edit.message_not_found'));
				return;
			}

			loadingModal.destroy();
			await createEditModal(orgId, conversationId, existingMessage);

			// Looked up only now: React remounts the row's toolbar while the modal is open.
			const nativeEdit = await findNativeEditButton(existingMessage.uuid);
			if (!nativeEdit) {
				cleanupEditState();
				showClaudeAlert(localize('common.error'), localize('edit.editor_not_found'));
				return;
			}
			pendingEditData = {};
			nativeEdit.click();
			setTimeout(() => autoSubmitEditWithText(editMessage.text), 100);
		} catch (error) {
			if (error.message === 'Edit cancelled by user') {
				log('Edit cancelled — no side effects');
			} else {
				log.error('Advanced edit error:', error);
			}
		} finally {
			loadingModal.destroy();
			editSessionActive = false;
		}
	}

	// The live native edit button of a user message. Its toolbar is deferred (data-deferred,
	// a lone sr-only "show actions" button) until hovered or focused; focusing that button mounts it.
	async function findNativeEditButton(uuid) {
		const row = document.querySelector(`[data-turn-key="${CSS.escape(uuid)}"]`);
		if (!row) return null;
		const selector = '[data-testid="user-message-edit"]';
		if (!row.querySelector(selector)) {
			row.querySelector('[data-cds="MessageActions"][data-deferred] button')?.focus();
			await new Promise(resolve => setTimeout(resolve, 50)); // the toolbar mounts asynchronously
		}
		return row.querySelector(selector);
	}

	// The native edit UI is no longer a <form> with a submit button: it swaps the
	// message body for a bare textarea and the message toolbar for [Cancel, Save].
	function findNativeEditControls() {
		// Not by aria-label ("Edit message"): claude.ai localizes it. The row only holds a textarea while editing.
		const textarea = document.querySelector('[data-cds="UserMessage"] textarea');
		const row = textarea?.closest('[data-cds="UserMessage"]');
		if (!row) return null;

		// Neither button carries an aria-label or a type we can key off, but Save is
		// always the confirming one at the end of the pair.
		const buttons = row.querySelectorAll('button');
		if (buttons.length < 2) return null;

		return { textarea, saveButton: buttons[buttons.length - 1] };
	}

	// Give up after ~5s rather than retrying forever: a stuck pendingEditData would
	// hijack the next unrelated send.
	const AUTO_SUBMIT_MAX_ATTEMPTS = 100;

	function autoSubmitEditWithText(newText, attempt = 0) {
		if (!pendingEditData) return;

		const controls = findNativeEditControls();
		if (!controls) {
			if (attempt >= AUTO_SUBMIT_MAX_ATTEMPTS) {
				log.error('Advanced edit: never found the native edit textarea, aborting');
				pendingEditData = null;
				cleanupEditState();
				showClaudeAlert(localize('common.error'), localize('edit.editor_not_found'));
				return;
			}
			setTimeout(() => autoSubmitEditWithText(newText, attempt + 1), 50);
			return;
		}

		const { textarea, saveButton } = controls;
		textarea.focus();
		textarea.select();
		// Always append a space to guarantee the UI detects a change — the send patch overwrites the text anyway
		document.execCommand('insertText', false, newText + ' ');

		setTimeout(() => {
			saveButton.click();
		}, 100);
	}
	//#endregion

	//#region Modal UI Construction
	async function createEditModal(orgId, conversationId, existingMessage) {
		const conversation = new ClaudeConversation(orgId, conversationId);

		editMessage = new ClaudeMessage(conversation);
		editMessage.text = existingMessage.text.trim();
		editMessage.parent_message_uuid = existingMessage.parent_message_uuid;

		for (const file of existingMessage.files) {
			editMessage.attachFile(file);
		}

		return new Promise((resolve, reject) => {
			const content = document.createElement('div');
			content.className = 'space-y-4';

			const filesSection = buildFilesSection();
			content.appendChild(filesSection);

			const editorSection = buildEditorSection(editMessage.text);
			content.appendChild(editorSection);

			const modal = new ClaudeModal(localize('edit.modal_title'), content);

			// Make modal wider
			modal.modal.classList.remove('max-w-md');
			modal.modal.classList.add('max-w-2xl');

			// Add cancel button
			modal.addCancel(localize('shared.cancel'), () => {
				cleanupEditState();
				reject(new Error('Edit cancelled by user'));
			});

			// Add confirm button
			const submitBtn = modal.addConfirm(localize('edit.submit_edit'), async (btn) => {
				collectModalData();
				resolve();
				return true;
			});

			// Store button reference for upload status updates
			modal.backdrop.classList.add('claude-edit-modal');
			modal.backdrop.submitButton = submitBtn;

			modal.show();
		});
	}

	function cleanupEditState() {
		editMessage = null;
		fileElementMap.clear();
	}

	function buildFilesSection() {
		const container = document.createElement('div');
		container.className = 'border border-border-300 rounded-lg p-3';

		// Section header
		const header = document.createElement('h3');
		header.className = 'text-sm font-medium text-text-200 mb-2';
		header.textContent = localize('edit.files_attachments');
		container.appendChild(header);

		// Files list container - now with scrolling
		const filesList = document.createElement('div');
		filesList.className = CLAUDE_CLASSES.LIST_CONTAINER + ' mb-3';
		filesList.style.maxHeight = '200px';
		filesList.id = 'files-list';

		// Add files from editMessage
		for (const file of editMessage.files) {
			// ClaudeAttachment only in non-code-execution
			// ClaudeFile and ClaudeCodeExecutionFile both go to buildFileItem
			const item = file instanceof ClaudeAttachment
				? buildAttachmentItem(file)
				: buildFileItem(file);
			fileElementMap.set(item, file);
			filesList.appendChild(item);
		}

		container.appendChild(filesList);

		// Add file button
		const addButton = buildAddFileButton();
		container.appendChild(addButton);

		return container;
	}

	function buildEditorSection(promptText) {
		const container = document.createElement('div');
		container.className = 'border border-border-300 rounded-lg p-3';

		const label = document.createElement('span');
		label.className = 'text-sm font-medium text-text-200 mb-2 block';
		label.textContent = localize('edit.message_label');
		container.appendChild(label);

		const promptTA = document.createElement('textarea');
		promptTA.id = 'message-text';
		promptTA.className = CLAUDE_CLASSES.INPUT;
		promptTA.value = promptText;
		promptTA.placeholder = localize('edit.message_placeholder');
		promptTA.style.resize = 'none';
		promptTA.style.minHeight = '150px';
		promptTA.style.maxHeight = '400px';
		promptTA.style.overflowY = 'auto';
		container.appendChild(promptTA);

		const resize = (ta) => {
			const maxHeight = parseInt(getComputedStyle(ta).maxHeight);
			ta.style.height = 'auto';
			ta.style.height = Math.min(ta.scrollHeight, maxHeight) + 'px';
		};
		promptTA.oninput = () => resize(promptTA);

		setTimeout(() => resize(promptTA), 0);
		return container;
	}

	//#endregion

	//#region File Item Builders and Handlers
	function truncateFilename(filename, customMaxLength = null) {
		const maxLength = customMaxLength || (isMobileLayout() ? 20 : 60);

		if (filename.length <= maxLength) return filename;

		// Try to preserve the extension
		const lastDotIndex = filename.lastIndexOf('.');
		if (lastDotIndex > 0) {
			const name = filename.substring(0, lastDotIndex);
			const extension = filename.substring(lastDotIndex);

			// If extension is reasonable length (<=5 chars like .docx)
			if (extension.length <= 5) {
				const availableLength = maxLength - extension.length - 3; // -3 for "..."
				if (availableLength > 0) {
					return name.substring(0, availableLength) + '...' + extension;
				}
			}
		}

		// Fallback: just truncate and add ellipsis
		return filename.substring(0, maxLength - 3) + '...';
	}


	function buildUploadingFileItem(file) {
		const item = document.createElement('div');
		item.className = CLAUDE_CLASSES.LIST_ITEM + " opacity-75" + ' flex items-center gap-2';
		item.dataset.uploading = 'true';
		item.dataset.fileType = 'files_v2';

		// Loading spinner or placeholder icon
		const icon = document.createElement('div');
		icon.className = 'w-8 h-8 bg-bg-300 rounded flex items-center justify-center text-text-400';

		// Add spinning animation
		const spinner = document.createElement('div');
		spinner.className = 'animate-spin h-5 w-5 border-2 border-text-400 border-t-transparent rounded-full';
		icon.appendChild(spinner);
		item.appendChild(icon);

		// File name with uploading indicator
		const name = document.createElement('span');
		name.className = 'flex-1 text-sm text-text-100';
		name.textContent = truncateFilename(file.name) + ' ';
		const uploadingTag = document.createElement('span');
		uploadingTag.className = 'text-text-400 text-xs';
		uploadingTag.textContent = localize('edit.uploading_tag');
		name.appendChild(uploadingTag);
		name.title = file.name;
		item.appendChild(name);

		// Remove button (disabled during upload)
		const removeBtn = createClaudeButton(localize('edit.remove'), 'secondary');
		removeBtn.classList.add('!min-w-0', '!px-2', '!h-7', '!text-xs');
		removeBtn.disabled = true;
		removeBtn.style.opacity = '0.5';
		item.appendChild(removeBtn);

		return item;
	}


	function buildFileItem(file) {
		// Accepts ClaudeFile or ClaudeCodeExecutionFile
		const item = document.createElement('div');
		item.className = CLAUDE_CLASSES.LIST_ITEM + ' flex items-center gap-2';

		// File preview/icon
		const icon = document.createElement('div');
		icon.className = 'w-8 h-8 bg-bg-300 rounded overflow-hidden flex items-center justify-center';

		// Only ClaudeFile has thumbnail_asset (ClaudeCodeExecutionFile does not)
		if (file.file_kind === 'image' && file.thumbnail_asset?.url) {
			const img = document.createElement('img');
			img.src = file.thumbnail_asset.url;
			img.className = 'w-full h-full object-cover';
			icon.appendChild(img);
		} else {
			icon.innerHTML = file.file_kind === 'document' ? '📄' : '📎';
		}
		item.appendChild(icon);

		// File name
		const name = document.createElement('span');
		name.className = 'flex-1 text-sm text-text-100';
		name.textContent = truncateFilename(file.file_name);
		name.title = file.file_name;
		item.appendChild(name);

		// Remove button
		const removeBtn = createClaudeButton(localize('edit.remove'), 'secondary');
		removeBtn.classList.add('!min-w-0', '!px-2', '!h-7', '!text-xs');
		removeBtn.onclick = () => handleRemoveFile(item, file);
		item.appendChild(removeBtn);
		return item;
	}

	function handleRemoveFile(element, file) {
		element.remove();
		fileElementMap.delete(element);

		editMessage.removeFile(file);
	}

	function buildAttachmentItem(attachment) {
		// Accepts ClaudeAttachment instance
		const item = document.createElement('div');
		item.className = CLAUDE_CLASSES.LIST_ITEM + ' flex items-center gap-2';

		// Attachment icon
		const icon = document.createElement('div');
		icon.className = 'w-8 h-8 bg-bg-300 rounded flex items-center justify-center text-text-400';
		icon.innerHTML = '📎';
		item.appendChild(icon);

		// Attachment name
		const name = document.createElement('span');
		name.className = 'flex-1 text-sm text-text-100';
		name.textContent = truncateFilename(attachment.file_name);
		name.title = attachment.file_name;
		item.appendChild(name);

		// Remove button
		const removeBtn = createClaudeButton(localize('edit.remove'), 'secondary');
		removeBtn.classList.add('!min-w-0', '!px-2', '!h-7', '!text-xs');
		removeBtn.onclick = () => handleRemoveFile(item, attachment);
		item.appendChild(removeBtn);

		return item;
	}

	function buildAddFileButton() {
		const container = document.createElement('div');
		container.className = 'space-y-2';

		// Buttons container - now with flex-wrap for responsive layout
		const buttonsDiv = document.createElement('div');
		buttonsDiv.className = 'flex gap-2 flex-wrap';

		// Add attachment button (text files) - updated description
		const addAttachmentBtn = createClaudeButton(localize('edit.add_text_file'), 'secondary');
		addAttachmentBtn.style.minWidth = '200px';
		addAttachmentBtn.style.flex = '1';
		addAttachmentBtn.onclick = () => handleAddAttachment();
		buttonsDiv.appendChild(addAttachmentBtn);

		// Add file button (images, PDFs, etc)
		const addFileBtn = createClaudeButton(localize('edit.add_file'), 'secondary');
		addFileBtn.style.minWidth = '200px';
		addFileBtn.style.flex = '1';
		addFileBtn.onclick = () => handleAddFile();
		buttonsDiv.appendChild(addFileBtn);

		container.appendChild(buttonsDiv);

		// Hidden file input for attachments - now accepts ANY text file
		const attachmentInput = document.createElement('input');
		attachmentInput.type = 'file';
		// Accept any text/* MIME type, plus common code/text extensions
		attachmentInput.accept = [
			'text/*',  // Any text MIME type
			'.txt', '.md', '.csv', '.log', '.json', '.xml', '.yaml', '.yml',
			'.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
			'.py', '.pyw', '.ipynb',
			'.java', '.class',
			'.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.hxx',
			'.cs', '.vb',
			'.php', '.php3', '.php4', '.php5',
			'.rb', '.erb',
			'.go',
			'.rs',
			'.swift',
			'.kt', '.kts',
			'.scala',
			'.r', '.R',
			'.m', '.mm',
			'.pl', '.pm',
			'.lua',
			'.sh', '.bash', '.zsh', '.fish', '.bat', '.cmd', '.ps1',
			'.sql',
			'.html', '.htm', '.xhtml',
			'.css', '.scss', '.sass', '.less',
			'.vue',
			'.svelte',
			'.dart',
			'.elm',
			'.ex', '.exs',
			'.clj', '.cljs',
			'.lisp', '.lsp',
			'.hs',
			'.ml', '.mli',
			'.fs', '.fsi', '.fsx',
			'.nim',
			'.zig',
			'.v',
			'.tf', '.tfvars',
			'.dockerfile', '.containerfile',
			'.makefile', '.mk',
			'.cmake',
			'.gradle', '.gradle.kts',
			'.ini', '.cfg', '.conf', '.config',
			'.toml',
			'.env',
			'.gitignore', '.dockerignore',
			'.editorconfig',
			'.properties',
			'.plist',
			'.asm', '.s'
		].join(',');
		attachmentInput.multiple = true;
		attachmentInput.style.display = 'none';
		attachmentInput.id = 'attachment-input';
		attachmentInput.onchange = async (e) => {
			// Verify files are actually text before processing
			const files = Array.from(e.target.files);
			const validFiles = [];

			for (const file of files) {
				// Check if it's likely a text file by trying to read first few bytes
				if (await isLikelyTextFile(file)) {
					validFiles.push(file);
				} else {
					log.warn(`Skipping ${file.name} - doesn't appear to be a text file`);
				}
			}

			if (validFiles.length > 0) {
				processSelectedAttachments(validFiles);
			}
		};
		container.appendChild(attachmentInput);

		// Hidden file input for real files
		const fileInput = document.createElement('input');
		fileInput.type = 'file';
		fileInput.accept = 'image/*, .pdf, .doc, .docx, .xls, .xlsx, .ppt, .pptx';
		fileInput.multiple = true;
		fileInput.style.display = 'none';
		fileInput.id = 'file-input';
		fileInput.onchange = (e) => processSelectedFiles(e.target.files);
		container.appendChild(fileInput);

		return container;
	}

	function handleAddAttachment() {
		document.getElementById('attachment-input').click();
	}

	function handleAddFile() {
		document.getElementById('file-input').click();
	}
	//#endregion

	//#region File Handling
	async function processSelectedFiles(files) {
		const filesList = document.getElementById('files-list');

		const filesArray = Array.from(files);
		if (filesArray.length === 0) return;

		let remainingUploads = filesArray.length;

		// Disable submit button with initial count
		updateSubmitButtonState(true, remainingUploads);

		// Create all uploading items first
		const uploadPromises = filesArray.map(async (file) => {
			// Create an uploading file item with placeholder
			const uploadingItem = buildUploadingFileItem(file);
			filesList.appendChild(uploadingItem);

			try {
				// Use editMessage.addFile() which handles code execution vs non-code-execution
				const result = await editMessage.addFile(file, file.name);

				// Replace uploading item with real file/attachment item
				// result could be ClaudeFile, ClaudeCodeExecutionFile, or ClaudeAttachment
				const itemElement = result instanceof ClaudeAttachment
					? buildAttachmentItem(result)
					: buildFileItem(result);
				fileElementMap.set(itemElement, result);
				uploadingItem.replaceWith(itemElement);

				// Decrement and update button
				remainingUploads--;
				updateSubmitButtonState(remainingUploads > 0, remainingUploads);

				return { success: true, file: file.name };

			} catch (error) {
				log.error(`Failed to upload ${file.name}:`, error);

				// Convert to error state
				const icon = uploadingItem.querySelector('.w-8.h-8');
				icon.innerHTML = '❌';

				const nameSpan = uploadingItem.querySelector('span.text-text-100');
				nameSpan.textContent = truncateFilename(file.name) + ' ';
				const failedTag = document.createElement('span');
				failedTag.className = 'text-red-600 text-xs';
				failedTag.textContent = localize('edit.upload_failed_tag');
				nameSpan.appendChild(failedTag);
				nameSpan.title = file.name;

				// Make remove button work
				const removeBtn = uploadingItem.querySelector('button');
				removeBtn.disabled = false;
				removeBtn.style.opacity = '1';
				removeBtn.onclick = () => uploadingItem.remove();

				// Decrement and update button even on failure
				remainingUploads--;
				updateSubmitButtonState(remainingUploads > 0, remainingUploads);

				return { success: false, file: file.name, error };
			}
		});

		// Wait for all uploads to complete
		const results = await Promise.allSettled(uploadPromises);

		// Final check to ensure button is enabled
		updateSubmitButtonState(false, 0);

		// Log summary
		const succeeded = results.filter(r => r.status === 'fulfilled' && r.value.success).length;
		const failed = results.length - succeeded;
		log(`Upload complete: ${succeeded} succeeded, ${failed} failed`);
	}

	function updateSubmitButtonState(uploading, count = 0) {
		// Find our specific modal and its submit button
		const modal = document.querySelector('.claude-edit-modal');
		if (!modal || !modal.submitButton) return;

		if (uploading && count > 0) {
			modal.submitButton.disabled = true;
			modal.submitButton.textContent = localize('edit.submit_edit_uploading', { n: fmtNum(count) });
			modal.submitButton.style.opacity = '0.5';
			modal.submitButton.style.cursor = 'not-allowed';
		} else {
			modal.submitButton.disabled = false;
			modal.submitButton.textContent = localize('edit.submit_edit');
			modal.submitButton.style.opacity = '1';
			modal.submitButton.style.cursor = 'pointer';
		}
	}

	async function processSelectedAttachments(files) {
		const filesList = document.getElementById('files-list');

		for (const file of files) {
			// Read the text content
			const content = await readTextFile(file);

			// Use editMessage.addFile() with text content
			// In code execution mode: returns ClaudeCodeExecutionFile
			// In non-code-execution mode: returns ClaudeAttachment
			const result = await editMessage.addFile(content, file.name);

			// Build appropriate item based on result type
			const item = result instanceof ClaudeAttachment
				? buildAttachmentItem(result)
				: buildFileItem(result);
			fileElementMap.set(item, result);
			filesList.appendChild(item);
		}
	}

	// Ctrl+V of files into the modal, handled like "Add file" (addFile turns text files into text
	// attachments). A plain text paste is left alone. On window, in the capture phase, from
	// document_start: ahead of claude.ai's own paste handling, which would otherwise also attach the
	// files to the composer behind the modal.
	window.addEventListener('paste', (e) => {
		if (!editMessage || !document.querySelector('.claude-edit-modal')) return;
		const files = Array.from(e.clipboardData?.files ?? []);
		if (files.length === 0) return;
		// Office apps put a picture of the copied text on the clipboard next to the text: a text paste.
		// Not when the text is only the files' names, as with files copied in the macOS Finder.
		const names = new Set(files.map(f => f.name));
		const lines = e.clipboardData.getData('text/plain').split(/[\r\n]+/).map(line => line.trim()).filter(Boolean);
		const textIsNames = lines.every(line => names.has(line.split(/[\\/]/).pop()));
		// Nor when it's just the image's address, which "Copy image" can put next to the image.
		const textIsUrl = lines.length === 1 && /^(https?|data|blob):\S+$/i.test(lines[0]);
		if (!textIsNames && !textIsUrl && files.every(f => f.type.startsWith('image/'))) return;

		e.preventDefault();
		e.stopImmediatePropagation();
		processSelectedFiles(files);
	}, true);

	function collectModalData() {
		editMessage.text = document.getElementById('message-text').value;
	}

	async function readTextFile(file) {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = (e) => resolve(e.target.result);
			reader.onerror = (e) => reject(e);
			reader.readAsText(file);
		});
	}

	// The edit's send_message, rebuilt from the modal: its text, its uploaded or kept files by id, and its
	// text attachments inline. Files removed in the modal are simply not sent.
	function applyEdit(send) {
		const { files_v2, attachments } = editMessage._getFilesJSON();
		send.text = editMessage.text;
		send.attachments = files_v2.map(file => ({
			id: file.file_uuid,
			file_name: file.file_name,
			file_kind: file.file_kind === 'image' ? 'FILE_KIND_IMAGE' : 'FILE_KIND_DOCUMENT',
		}));
		send.inline_attachments = attachments.map(attachment => ({
			file_name: attachment.file_name,
			file_size: String(attachment.file_size ?? attachment.extracted_content?.length ?? 0),
			file_type: attachment.file_type || 'text/plain',
			extracted_content: attachment.extracted_content ?? '',
		}));
	}
	//#endregion

	//#region Queued messages
	// A message sent while Claude is still answering waits in claude.ai's queue ("Send now" under it,
	// Message.send_state SEND_STATE_QUEUED) and isn't in the conversation until it goes out, so Advanced
	// Edit can't find it. Its row has the native edit button all the same, so ours would show too: a
	// style rule hides it on those rows (user rows are keyed by their message id, see message-ui.js),
	// kept in step with the stream. NOT_SENT messages aren't in the conversation either.
	const UNSENT_STATES = new Set(['SEND_STATE_QUEUED', 'SEND_STATE_NOT_SENT']);
	const unsentByConversation = new Map(); // conversationId -> Set of message ids
	const unsentStyle = document.createElement('style');

	function updateUnsentStyle() {
		const ids = [...unsentByConversation.values()].flatMap(ids => [...ids]);
		unsentStyle.textContent = ids.length === 0 ? '' : ids
			.map(id => `[data-turn-key="${CSS.escape(id)}"] .advanced-edit-button`)
			.join(',\n') + ' { display: none !important; }';
		if (!unsentStyle.isConnected) (document.head ?? document.documentElement).appendChild(unsentStyle);
	}

	QolBardHost.observe(function trackUnsentMessages(event, ctx) {
		const update = event.update;
		if (!update || !ctx.conversationId) return;
		const previous = unsentByConversation.get(ctx.conversationId);
		const unsent = update.replace_all_state || !previous ? new Set() : new Set(previous);
		// Updates carry whole messages, so one without the state has been sent.
		for (const message of update.messages ?? []) {
			if (UNSENT_STATES.has(message.send_state)) unsent.add(message.id);
			else unsent.delete(message.id);
		}
		for (const id of update.deleted_message_ids ?? []) unsent.delete(id);
		if ([...unsent].join() === [...(previous ?? [])].join()) return;
		unsentByConversation.set(ctx.conversationId, unsent);
		updateUnsentStyle();
	}, { label: 'advanced-edit-unsent' });
	//#endregion

	//#region Send rewriting
	// claude.ai's own edit (submitted by autoSubmitEditWithText) goes out as a PerformAction
	// send_message, which the interceptor host hands to this patch before it leaves.
	QolBardHost.onSend(function advancedEdit(send) {
		if (!pendingEditData || !editMessage) return false;
		pendingEditData = null;
		try {
			applyEdit(send);
			log('Applied the advanced edit to the send');
			return true;
		} catch (error) {
			log.error('Error applying edit modifications, sent as is:', error);
			return false;
		} finally {
			cleanupEditState();
		}
	}, { label: 'advanced-edit' });
	//#endregion

	MessageButtonBar.register({
		buttonClass: 'advanced-edit-button',
		target: 'user',
		createFn: createAdvancedEditButton,
		pages: ['chat'],
	});
})();
