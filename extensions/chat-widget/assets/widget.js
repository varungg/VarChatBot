/**
 * VarChatBot — Storefront Widget
 * Injected via Shopify Theme App Extension.
 * Config is injected by the Liquid block (window.__varchatbotConfig)
 * or via server-side template replacement ({{...}} placeholders).
 *
 * Features:
 *   ✓ Welcome screen with quick-action buttons
 *   ✓ Order tracking flow with dedicated input
 *   ✓ SSE streaming for real-time token display
 *   ✓ Rich message rendering (markdown, product cards, links)
 *   ✓ Session-scoped conversation history (no localStorage)
 *   ✓ Source citations shown below AI responses
 *   ✓ Feedback buttons (👍/👎) on each bot message
 *   ✓ Keyboard accessible, ARIA labelled
 *   ✓ Zero external dependencies
 */
(function () {
  'use strict';

  // Config: prefer Liquid-injected config, fall back to template placeholders
  const _cfg       = window.__varchatbotConfig || {};
  const API_BASE   = _cfg.apiBase    || '{{API_BASE_URL}}';
  const TENANT_ID  = _cfg.tenantShop || '{{TENANT_ID}}';
  const PRIMARY    = _cfg.primaryColor || '{{PRIMARY_COLOR}}' || '#2563eb';
  const BOT_NAME   = _cfg.botName    || '{{BOT_NAME}}' || 'Customer Support';
  const GREETING   = _cfg.greeting   || 'Hi! How can we help you today?';
  const POSITION   = _cfg.position   || 'bottom-right';
  const ORDER_TRACKING = _cfg.orderTrackingEnabled !== false;

  if (window.__varchatbotInit) return;
  window.__varchatbotInit = true;

  // Session management — tab-scoped, no PII in localStorage
  const sessionId = (function () {
    const key = 'rv_session';
    let id = sessionStorage.getItem(key);
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem(key, id); }
    return id;
  })();

  let history = [];
  let isOpen = false;
  let isStreaming = false;
  let hasInteracted = false; // tracks if user has moved past welcome screen

  // ── Color helpers ─────────────────────────────────────────
  function hexToRgb(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r}, ${g}, ${b}`;
  }
  const PRIMARY_RGB = hexToRgb(PRIMARY);

  // ── Styles ──────────────────────────────────────────────
  const css = `
    #rv-root *, #rv-root *::before, #rv-root *::after { box-sizing: border-box; margin: 0; padding: 0; }

    /* FAB button */
    #rv-fab {
      position: fixed; bottom: 24px;
      ${POSITION === 'bottom-left' ? 'left: 24px;' : 'right: 24px;'}
      width: 60px; height: 60px; border-radius: 50%;
      background: ${PRIMARY}; border: none; cursor: pointer;
      z-index: 9999; box-shadow: 0 4px 20px rgba(${PRIMARY_RGB}, 0.4);
      display: flex; align-items: center; justify-content: center;
      transition: transform 0.2s, box-shadow 0.2s;
    }
    #rv-fab:hover { transform: scale(1.08); box-shadow: 0 6px 28px rgba(${PRIMARY_RGB}, 0.5); }
    #rv-fab .rv-fab-badge {
      position: absolute; top: -2px; right: -2px;
      width: 18px; height: 18px; background: #ef4444; border-radius: 50%;
      border: 2px solid #fff; display: none;
    }

    /* Panel */
    #rv-panel {
      position: fixed; bottom: 96px;
      ${POSITION === 'bottom-left' ? 'left: 24px;' : 'right: 24px;'}
      width: 400px; height: 580px; background: #fff;
      border-radius: 20px; z-index: 9998;
      box-shadow: 0 20px 60px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05);
      display: flex; flex-direction: column; overflow: hidden;
      transition: opacity 0.3s ease, transform 0.3s ease;
      transform-origin: ${POSITION === 'bottom-left' ? 'bottom left' : 'bottom right'};
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    #rv-panel.rv-hidden { opacity: 0; transform: scale(0.92) translateY(16px); pointer-events: none; }

    /* Header */
    #rv-header {
      padding: 18px 20px; background: linear-gradient(135deg, ${PRIMARY}, ${PRIMARY}dd);
      color: #fff; display: flex; align-items: center; gap: 12px;
      position: relative;
    }
    #rv-header-avatar {
      width: 40px; height: 40px; border-radius: 50%; background: rgba(255,255,255,0.2);
      display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
    #rv-header-info { flex: 1; }
    #rv-header-name { font-weight: 600; font-size: 15px; }
    #rv-header-status { font-size: 12px; opacity: 0.85; display: flex; align-items: center; gap: 5px; }
    #rv-header-status::before {
      content: ''; width: 7px; height: 7px; border-radius: 50%;
      background: #4ade80; display: inline-block;
    }
    #rv-close { background: none; border: none; color: rgba(255,255,255,0.8);
      cursor: pointer; font-size: 20px; line-height: 1; padding: 4px;
      border-radius: 6px; transition: background 0.15s; }
    #rv-close:hover { background: rgba(255,255,255,0.15); }

    /* Messages area */
    #rv-msgs { flex: 1; overflow-y: auto; padding: 16px; display: flex;
      flex-direction: column; gap: 12px; scroll-behavior: smooth;
      background: #f8fafc; }

    /* Welcome screen */
    .rv-welcome { display: flex; flex-direction: column; align-items: center;
      justify-content: center; height: 100%; padding: 24px; text-align: center; }
    .rv-welcome-icon {
      width: 64px; height: 64px; border-radius: 50%;
      background: linear-gradient(135deg, ${PRIMARY}20, ${PRIMARY}10);
      display: flex; align-items: center; justify-content: center;
      margin-bottom: 16px;
    }
    .rv-welcome-title { font-size: 18px; font-weight: 600; color: #1e293b; margin-bottom: 6px; }
    .rv-welcome-sub { font-size: 13px; color: #64748b; margin-bottom: 24px; line-height: 1.5; }
    .rv-welcome-actions { display: flex; flex-direction: column; gap: 10px; width: 100%; max-width: 280px; }
    .rv-welcome-btn {
      display: flex; align-items: center; gap: 12px;
      padding: 14px 18px; border-radius: 14px; border: 1.5px solid #e2e8f0;
      background: #fff; cursor: pointer; transition: all 0.2s; text-align: left;
    }
    .rv-welcome-btn:hover { border-color: ${PRIMARY}; background: ${PRIMARY}08;
      box-shadow: 0 2px 12px rgba(${PRIMARY_RGB}, 0.1); transform: translateY(-1px); }
    .rv-welcome-btn-icon {
      width: 40px; height: 40px; border-radius: 12px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center; font-size: 18px;
    }
    .rv-welcome-btn-icon.chat { background: ${PRIMARY}15; }
    .rv-welcome-btn-icon.order { background: #f59e0b18; }
    .rv-welcome-btn-text { font-size: 14px; font-weight: 500; color: #1e293b; }
    .rv-welcome-btn-desc { font-size: 11px; color: #94a3b8; margin-top: 2px; }

    /* Quick suggestions */
    .rv-suggestions { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 4px; margin-top: 4px; }
    .rv-suggestion-btn {
      font-size: 12px; padding: 7px 14px; border-radius: 20px;
      border: 1px solid #e2e8f0; background: #fff; color: #475569;
      cursor: pointer; transition: all 0.15s; white-space: nowrap;
    }
    .rv-suggestion-btn:hover { border-color: ${PRIMARY}; color: ${PRIMARY}; background: ${PRIMARY}08; }

    /* Message bubbles */
    .rv-msg-wrap { display: flex; flex-direction: column; max-width: 85%; animation: rv-fadeIn 0.3s ease; }
    .rv-msg-wrap.user { align-self: flex-end; align-items: flex-end; }
    .rv-msg-wrap.bot { align-self: flex-start; align-items: flex-start; }
    @keyframes rv-fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }

    .rv-msg-row { display: flex; align-items: flex-end; gap: 8px; }
    .rv-msg-row.user { flex-direction: row-reverse; }
    .rv-bot-avatar {
      width: 28px; height: 28px; border-radius: 50%; flex-shrink: 0;
      background: linear-gradient(135deg, ${PRIMARY}, ${PRIMARY}cc);
      display: flex; align-items: center; justify-content: center;
    }

    .rv-bubble { padding: 12px 16px; border-radius: 18px;
      font-size: 14px; line-height: 1.6; word-break: break-word; }
    .rv-bubble.user {
      background: ${PRIMARY}; color: #fff;
      border-bottom-right-radius: 6px;
    }
    .rv-bubble.bot {
      background: #fff; color: #1e293b;
      border: 1px solid #e8ecf1;
      border-bottom-left-radius: 6px;
      box-shadow: 0 1px 3px rgba(0,0,0,0.04);
    }

    /* Markdown rendering in bot messages */
    .rv-bubble.bot p { margin: 0 0 8px 0; }
    .rv-bubble.bot p:last-child { margin-bottom: 0; }
    .rv-bubble.bot strong, .rv-bubble.bot b { font-weight: 600; color: #0f172a; }
    .rv-bubble.bot ul, .rv-bubble.bot ol { margin: 6px 0; padding-left: 20px; }
    .rv-bubble.bot li { margin-bottom: 4px; }
    .rv-bubble.bot a { color: ${PRIMARY}; text-decoration: underline; text-underline-offset: 2px; }
    .rv-bubble.bot a:hover { opacity: 0.8; }

    /* Typing indicator */
    .rv-typing { display: flex; gap: 4px; padding: 14px 18px; align-items: center; }
    .rv-typing-dot {
      width: 7px; height: 7px; border-radius: 50%; background: #94a3b8;
      animation: rv-typingBounce 1.4s ease-in-out infinite;
    }
    .rv-typing-dot:nth-child(2) { animation-delay: 0.2s; }
    .rv-typing-dot:nth-child(3) { animation-delay: 0.4s; }
    @keyframes rv-typingBounce {
      0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
      30% { transform: translateY(-6px); opacity: 1; }
    }

    /* Product cards */
    .rv-products { display: flex; gap: 10px; overflow-x: auto; padding: 8px 2px; margin-top: 8px;
      scrollbar-width: thin; }
    .rv-products::-webkit-scrollbar { height: 4px; }
    .rv-products::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
    .rv-product-card {
      min-width: 180px; max-width: 200px; border-radius: 14px; border: 1px solid #e2e8f0;
      background: #fff; overflow: hidden; flex-shrink: 0; cursor: pointer;
      transition: all 0.2s; box-shadow: 0 1px 4px rgba(0,0,0,0.04);
    }
    .rv-product-card:hover { border-color: ${PRIMARY}; box-shadow: 0 4px 16px rgba(${PRIMARY_RGB}, 0.12);
      transform: translateY(-2px); }
    .rv-product-img {
      width: 100%; height: 120px; object-fit: cover; background: #f1f5f9;
      display: block;
    }
    .rv-product-img-placeholder {
      width: 100%; height: 120px; background: linear-gradient(135deg, #f1f5f9, #e2e8f0);
      display: flex; align-items: center; justify-content: center;
      color: #94a3b8; font-size: 28px;
    }
    .rv-product-body { padding: 10px 12px; }
    .rv-product-name { font-size: 13px; font-weight: 600; color: #1e293b;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rv-product-price { font-size: 14px; font-weight: 700; color: ${PRIMARY}; margin-top: 4px; }
    .rv-product-stock { font-size: 11px; margin-top: 4px; display: flex; align-items: center; gap: 4px; }
    .rv-product-stock.in-stock { color: #16a34a; }
    .rv-product-stock.out-of-stock { color: #dc2626; }
    .rv-product-stock::before {
      content: ''; width: 6px; height: 6px; border-radius: 50%; display: inline-block;
    }
    .rv-product-stock.in-stock::before { background: #16a34a; }
    .rv-product-stock.out-of-stock::before { background: #dc2626; }

    /* Sources & feedback */
    .rv-sources { font-size: 11px; color: #94a3b8; margin-top: 6px; padding: 0 4px; }
    .rv-feedback { display: flex; gap: 4px; margin-top: 6px; padding: 0 4px; }
    .rv-fb-btn { background: none; border: 1px solid #e8ecf1; border-radius: 8px;
      padding: 4px 10px; font-size: 12px; cursor: pointer; color: #94a3b8;
      transition: all 0.15s; display: flex; align-items: center; gap: 4px; }
    .rv-fb-btn:hover { border-color: ${PRIMARY}; color: ${PRIMARY}; }
    .rv-fb-btn.active { background: ${PRIMARY}12; border-color: ${PRIMARY}; color: ${PRIMARY}; }

    /* Order tracking input */
    .rv-order-input-wrap {
      display: flex; flex-direction: column; gap: 10px; padding: 4px;
      animation: rv-fadeIn 0.3s ease;
    }
    .rv-order-label { font-size: 13px; color: #475569; font-weight: 500; }
    .rv-order-row { display: flex; gap: 8px; }
    .rv-order-field {
      flex: 1; border: 1.5px solid #e2e8f0; border-radius: 10px;
      padding: 10px 14px; font-size: 14px; outline: none;
      font-family: inherit; transition: border-color 0.15s;
    }
    .rv-order-field:focus { border-color: ${PRIMARY}; }
    .rv-order-field::placeholder { color: #94a3b8; }
    .rv-order-submit {
      background: ${PRIMARY}; color: #fff; border: none; border-radius: 10px;
      padding: 10px 18px; font-size: 13px; font-weight: 600; cursor: pointer;
      transition: opacity 0.15s; white-space: nowrap;
    }
    .rv-order-submit:hover { opacity: 0.9; }
    .rv-order-back {
      font-size: 12px; color: #64748b; background: none; border: none;
      cursor: pointer; text-decoration: underline; text-underline-offset: 2px;
      padding: 0; align-self: flex-start;
    }

    /* Footer */
    #rv-footer { padding: 14px 16px; border-top: 1px solid #f1f5f9;
      display: flex; gap: 8px; background: #fff; }
    #rv-input { flex: 1; border: 1.5px solid #e8ecf1; border-radius: 12px;
      padding: 10px 14px; font-size: 14px; outline: none; resize: none;
      font-family: inherit; max-height: 100px; transition: border-color 0.15s;
      background: #f8fafc; }
    #rv-input:focus { border-color: ${PRIMARY}; background: #fff; }
    #rv-input::placeholder { color: #94a3b8; }
    #rv-send { background: ${PRIMARY}; color: #fff; border: none;
      border-radius: 12px; width: 42px; height: 42px; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      transition: all 0.15s; flex-shrink: 0; }
    #rv-send:hover { opacity: 0.9; transform: scale(1.04); }
    #rv-send:disabled { opacity: 0.4; cursor: not-allowed; transform: none; }
    #rv-powered { text-align: center; font-size: 10px; color: #cbd5e1;
      padding: 6px; background: #fff; }

    @media (max-width: 440px) {
      #rv-panel { width: calc(100vw - 16px); ${POSITION === 'bottom-left' ? 'left' : 'right'}: 8px; bottom: 84px; height: 70vh; }
    }
  `;

  const styleEl = document.createElement('style');
  styleEl.textContent = css;
  document.head.appendChild(styleEl);

  // ── DOM ─────────────────────────────────────────────────
  const root = document.createElement('div');
  root.id = 'rv-root';
  root.innerHTML = `
    <button id="rv-fab" aria-label="Open chat support">
      <svg width="26" height="26" fill="white" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/>
      </svg>
      <span class="rv-fab-badge"></span>
    </button>
    <div id="rv-panel" class="rv-hidden" role="dialog" aria-label="${BOT_NAME}">
      <div id="rv-header">
        <div id="rv-header-avatar">
          <svg width="20" height="20" fill="white" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>
        </div>
        <div id="rv-header-info">
          <div id="rv-header-name">${BOT_NAME}</div>
          <div id="rv-header-status">Online — typically replies instantly</div>
        </div>
        <button id="rv-close" aria-label="Close chat">&times;</button>
      </div>
      <div id="rv-msgs" role="log" aria-live="polite" aria-label="Chat messages"></div>
      <div id="rv-footer">
        <textarea id="rv-input" placeholder="Type your message..." rows="1"
          autocomplete="off" aria-label="Chat message input"></textarea>
        <button id="rv-send" aria-label="Send message">
          <svg width="18" height="18" fill="white" viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
        </button>
      </div>
      <div id="rv-powered">Powered by AI</div>
    </div>
  `;
  document.body.appendChild(root);

  const panel    = document.getElementById('rv-panel');
  const msgs     = document.getElementById('rv-msgs');
  const input    = document.getElementById('rv-input');
  const sendBtn  = document.getElementById('rv-send');

  // ── Markdown-lite parser ──────────────────────────────
  function renderMarkdown(text) {
    if (!text) return '';
    let html = escHtml(text);

    // Bold: **text** or __text__
    html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__(.+?)__/g, '<strong>$1</strong>');

    // Italic: *text* or _text_
    html = html.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');

    // Links: [text](url)
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

    // Bare URLs: https://...
    html = html.replace(/(?<!")(?<!=)(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

    // Unordered lists: lines starting with - or *
    html = html.replace(/^[\-\*]\s+(.+)$/gm, '<li>$1</li>');
    html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, '<ul>$1</ul>');

    // Paragraphs (double newline)
    html = html.replace(/\n\n/g, '</p><p>');
    html = '<p>' + html + '</p>';
    html = html.replace(/<p><\/p>/g, '');

    // Single newlines within paragraphs
    html = html.replace(/\n/g, '<br>');

    return html;
  }

  // ── Welcome screen ────────────────────────────────────
  function showWelcome() {
    msgs.innerHTML = '';
    const welcome = document.createElement('div');
    welcome.className = 'rv-welcome';
    welcome.innerHTML = `
      <div class="rv-welcome-icon">
        <svg width="28" height="28" fill="${PRIMARY}" viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>
      </div>
      <div class="rv-welcome-title">${escHtml(GREETING)}</div>
      <div class="rv-welcome-sub">Welcome to our store! Choose an option below.</div>
      <div class="rv-welcome-actions">
        <button class="rv-welcome-btn" data-action="chat">
          <div class="rv-welcome-btn-icon chat">💬</div>
          <div>
            <div class="rv-welcome-btn-text">Ask a Question</div>
            <div class="rv-welcome-btn-desc">Products, shipping, returns & more</div>
          </div>
        </button>
        ${ORDER_TRACKING ? `
        <button class="rv-welcome-btn" data-action="order">
          <div class="rv-welcome-btn-icon order">📦</div>
          <div>
            <div class="rv-welcome-btn-text">Track My Order</div>
            <div class="rv-welcome-btn-desc">Enter your order number to check status</div>
          </div>
        </button>` : ''}
      </div>
    `;
    msgs.appendChild(welcome);

    welcome.querySelector('[data-action="chat"]').addEventListener('click', startChatMode);
    const orderBtn = welcome.querySelector('[data-action="order"]');
    if (orderBtn) orderBtn.addEventListener('click', startOrderMode);
  }

  function startChatMode() {
    hasInteracted = true;
    msgs.innerHTML = '';
    input.disabled = false;
    input.placeholder = 'Type your message...';
    input.focus();

    // Show greeting + suggestions
    const { wrap } = appendBot("Hello! I'm here to help you with anything you need. 😊\n\nFeel free to ask me about our products, shipping, returns, or anything else!");
    showSuggestions(wrap);
  }

  function startOrderMode() {
    hasInteracted = true;
    msgs.innerHTML = '';

    // Show order tracking prompt
    const wrap = document.createElement('div');
    wrap.className = 'rv-msg-wrap bot';

    const row = document.createElement('div');
    row.className = 'rv-msg-row';

    const avatar = document.createElement('div');
    avatar.className = 'rv-bot-avatar';
    avatar.innerHTML = '<svg width="14" height="14" fill="white" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';

    const bubble = document.createElement('div');
    bubble.className = 'rv-bubble bot';
    bubble.innerHTML = '<p>Sure! I\'d be happy to help you track your order. 📦</p><p>Please enter your order number below and I\'ll look it up for you right away.</p>';

    row.appendChild(avatar);
    row.appendChild(bubble);
    wrap.appendChild(row);

    // Order input form
    const orderForm = document.createElement('div');
    orderForm.className = 'rv-order-input-wrap';
    orderForm.innerHTML = `
      <div class="rv-order-row">
        <input type="text" class="rv-order-field" placeholder="e.g. #1234 or ORD-5678" aria-label="Order number">
        <button class="rv-order-submit">Track</button>
      </div>
      <button class="rv-order-back">← Back to main menu</button>
    `;
    wrap.appendChild(orderForm);
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;

    const orderInput = orderForm.querySelector('.rv-order-field');
    const orderSubmit = orderForm.querySelector('.rv-order-submit');
    const backBtn = orderForm.querySelector('.rv-order-back');

    orderInput.focus();

    orderSubmit.addEventListener('click', () => {
      const orderNum = orderInput.value.trim();
      if (!orderNum) return;
      orderForm.remove();
      input.disabled = false;
      input.placeholder = 'Type your message...';
      sendMessage('I want to check the status of my order: ' + orderNum);
    });

    orderInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        orderSubmit.click();
      }
    });

    backBtn.addEventListener('click', () => {
      hasInteracted = false;
      showWelcome();
    });
  }

  function showSuggestions(afterWrap) {
    const suggestions = ['What products do you have?', 'Shipping info', 'Return policy', 'Track my order'];
    const div = document.createElement('div');
    div.className = 'rv-suggestions';
    suggestions.forEach(text => {
      const btn = document.createElement('button');
      btn.className = 'rv-suggestion-btn';
      btn.textContent = text;
      btn.addEventListener('click', () => {
        div.remove();
        if (text === 'Track my order') {
          startOrderMode();
        } else {
          sendMessage(text);
        }
      });
      div.appendChild(btn);
    });
    afterWrap.after(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  // ── UI helpers ───────────────────────────────────────────
  function toggle() {
    isOpen = !isOpen;
    panel.classList.toggle('rv-hidden', !isOpen);
    if (isOpen) {
      if (!hasInteracted && msgs.children.length === 0) {
        showWelcome();
      }
      if (hasInteracted) input.focus();
    }
  }

  function appendUser(text) {
    const wrap = document.createElement('div');
    wrap.className = 'rv-msg-wrap user';
    const row = document.createElement('div');
    row.className = 'rv-msg-row user';
    row.innerHTML = `<div class="rv-bubble user">${escHtml(text)}</div>`;
    wrap.appendChild(row);
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function appendBot(text, messageId) {
    const wrap = document.createElement('div');
    wrap.className = 'rv-msg-wrap bot';

    const row = document.createElement('div');
    row.className = 'rv-msg-row';

    const avatar = document.createElement('div');
    avatar.className = 'rv-bot-avatar';
    avatar.innerHTML = '<svg width="14" height="14" fill="white" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';

    const bubble = document.createElement('div');
    bubble.className = 'rv-bubble bot';
    if (text) bubble.innerHTML = renderMarkdown(text);
    if (messageId) bubble.dataset.messageId = messageId;

    row.appendChild(avatar);
    row.appendChild(bubble);
    wrap.appendChild(row);
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
    return { wrap, bubble };
  }

  function showTypingIndicator() {
    const wrap = document.createElement('div');
    wrap.className = 'rv-msg-wrap bot';
    wrap.id = 'rv-typing';

    const row = document.createElement('div');
    row.className = 'rv-msg-row';

    const avatar = document.createElement('div');
    avatar.className = 'rv-bot-avatar';
    avatar.innerHTML = '<svg width="14" height="14" fill="white" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/></svg>';

    const bubble = document.createElement('div');
    bubble.className = 'rv-bubble bot';
    bubble.innerHTML = '<div class="rv-typing"><span class="rv-typing-dot"></span><span class="rv-typing-dot"></span><span class="rv-typing-dot"></span></div>';

    row.appendChild(avatar);
    row.appendChild(bubble);
    wrap.appendChild(row);
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
    return wrap;
  }

  function removeTypingIndicator() {
    const el = document.getElementById('rv-typing');
    if (el) el.remove();
  }

  function addProducts(wrap, products) {
    if (!products?.length) return;
    const container = document.createElement('div');
    container.className = 'rv-products';

    products.forEach(product => {
      const card = document.createElement('div');
      card.className = 'rv-product-card';
      if (product.url) {
        card.addEventListener('click', () => window.open(product.url, '_blank'));
        card.style.cursor = 'pointer';
      }

      let imgHtml;
      if (product.image) {
        imgHtml = `<img class="rv-product-img" src="${escAttr(product.image)}" alt="${escAttr(product.name)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div class="rv-product-img-placeholder" style="display:none">🛍️</div>`;
      } else {
        imgHtml = `<div class="rv-product-img-placeholder">🛍️</div>`;
      }

      const stockClass = product.inStock ? 'in-stock' : 'out-of-stock';
      const stockText = product.inStock ? 'In Stock' : 'Out of Stock';

      card.innerHTML = `
        ${imgHtml}
        <div class="rv-product-body">
          <div class="rv-product-name" title="${escAttr(product.name)}">${escHtml(product.name)}</div>
          ${product.price ? `<div class="rv-product-price">${escHtml(product.price)}</div>` : ''}
          <div class="rv-product-stock ${stockClass}">${stockText}</div>
        </div>
      `;
      container.appendChild(card);
    });

    wrap.appendChild(container);
  }

  function addSources(wrap, sources) {
    if (!sources?.length) return;
    const div = document.createElement('div');
    div.className = 'rv-sources';
    div.textContent = '📎 ' + sources.map(s => s.name).join(', ');
    wrap.appendChild(div);
  }

  function addFeedback(wrap, messageId) {
    const fb = document.createElement('div');
    fb.className = 'rv-feedback';
    [
      { emoji: '👍', label: 'Helpful' },
      { emoji: '👎', label: 'Not helpful' },
    ].forEach((item, i) => {
      const btn = document.createElement('button');
      btn.className = 'rv-fb-btn';
      btn.innerHTML = `${item.emoji} <span>${item.label}</span>`;
      btn.onclick = () => {
        fb.querySelectorAll('.rv-fb-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        fetch(`${API_BASE}/api/chat/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-varchatbot-tenant': TENANT_ID },
          body: JSON.stringify({ messageId, feedback: i === 0 ? 'up' : 'down' }),
        }).catch(() => {});
      };
      fb.appendChild(btn);
    });
    wrap.appendChild(fb);
  }

  function escHtml(str) {
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function escAttr(str) {
    return str.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  function setLoading(loading) {
    isStreaming = loading;
    sendBtn.disabled = loading;
    input.disabled = loading;
  }

  // ── Send message with SSE streaming ─────────────────────
  async function sendMessage(text) {
    if (!text) text = input.value.trim();
    if (!text || isStreaming) return;
    input.value = '';
    input.style.height = 'auto';

    if (!hasInteracted) {
      hasInteracted = true;
      msgs.innerHTML = '';
    }

    // Remove any suggestion buttons
    msgs.querySelectorAll('.rv-suggestions').forEach(el => el.remove());

    appendUser(text);
    showTypingIndicator();
    setLoading(true);

    try {
      const response = await fetch(`${API_BASE}/api/chat?stream=true`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-varchatbot-tenant': TENANT_ID,
        },
        body: JSON.stringify({ sessionId, message: text, history, stream: true }),
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      // Remove typing indicator and show actual response bubble
      removeTypingIndicator();
      const { wrap, bubble } = appendBot('');

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullText = '';
      let sources = [];
      let products = [];
      let messageId = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const raw = decoder.decode(value, { stream: true });
        const events = raw.split('\n\n').filter(Boolean);

        for (const event of events) {
          if (!event.startsWith('data: ')) continue;
          try {
            const parsed = JSON.parse(event.slice(6));
            if (parsed.type === 'sources') {
              sources = parsed.sources;
              products = parsed.products || [];
            } else if (parsed.type === 'delta') {
              fullText += parsed.text;
              bubble.innerHTML = renderMarkdown(fullText);
              msgs.scrollTop = msgs.scrollHeight;
            } else if (parsed.type === 'done') {
              messageId = parsed.messageId;
            }
          } catch {}
        }
      }

      if (!fullText) bubble.innerHTML = renderMarkdown("I'm sorry, I'm having a bit of trouble right now. Could you try asking again?");

      addProducts(wrap, products);
      addSources(wrap, sources);
      if (messageId) addFeedback(wrap, messageId);

      history.push({ role: 'user', content: text });
      history.push({ role: 'assistant', content: fullText });
      if (history.length > 20) history = history.slice(-20);

    } catch {
      removeTypingIndicator();
      appendBot("I'm sorry, I'm having trouble connecting right now. Please try again in a moment. 🙏");
    } finally {
      setLoading(false);
      msgs.scrollTop = msgs.scrollHeight;
    }
  }

  // ── Event listeners ──────────────────────────────────────
  document.getElementById('rv-fab').addEventListener('click', toggle);
  document.getElementById('rv-close').addEventListener('click', toggle);
  sendBtn.addEventListener('click', () => sendMessage());

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Auto-resize textarea
  input.addEventListener('input', function () {
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 100) + 'px';
  });

})();
