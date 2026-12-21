(function () {
  'use strict';

  const API_BASE = ((window.XBET_DASHBOARD_CONFIG && window.XBET_DASHBOARD_CONFIG.API_BASE) || '').replace(/\/$/, '');

  // Bearer token stays strictly in JS memory (never localStorage/sessionStorage).
  let adminToken = '';
  let needsSetup = false;
  let activeView = 'overview';
  let overviewData = null;
  let depFilter = 'pending';
  let wdFilter = 'pending';
  let depSearch = '';
  let wdSearch = '';
  let userSearch = '';
  let supportThreads = [];
  let supportSelectedUserId = '';
  let supportActiveData = null;
  let supportSearch = '';
  let supportDraft = '';
  let pollTimer = null;

  const VIEW_LABELS = {
    overview: 'نظرة عامة',
    deposits: 'طلبات الإيداع',
    withdraws: 'طلبات السحب',
    users: 'إدارة الحسابات',
    charge: 'شحن / خصم بالـ ID',
    notifications: 'إرسال الإشعارات',
    support: 'الدعم الفني (محادثة لكل حساب)',
    settings: 'الإعدادات وسجل العمليات'
  };

  const STATUS_LABELS = {
    pending: 'قيد المراجعة',
    completed: 'مقبول',
    rejected: 'مرفوض',
    active: 'نشط',
    banned: 'محظور'
  };

  const METHOD_LABELS = {
    vodafone: 'فودافون كاش',
    etisalat: 'اتصالات كاش',
    orange: 'أورنج كاش',
    wepay: 'وي باي',
    axis: 'اكسس'
  };

  // DOM helpers (always safe textContent — never innerHTML with untrusted data)
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = v;
        else if (k === 'text') node.textContent = String(v);
        else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else {
          node.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const ch of children) {
        if (ch === null || ch === undefined || ch === false) continue;
        node.appendChild(typeof ch === 'string' ? document.createTextNode(ch) : ch);
      }
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function formatEGP(val) {
    const num = Number.isFinite(Number(val)) ? Number(val) : 0;
    const hasDec = Math.abs(num - Math.round(num)) > 0.005;
    return (
      num.toLocaleString('en-US', {
        minimumFractionDigits: hasDec ? 2 : 0,
        maximumFractionDigits: 2
      }) + ' ج.م'
    );
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('ar-EG', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function showToast(message, tone) {
    const root = document.getElementById('toast-root');
    const t = el('div', { className: 'toast' + (tone ? ' is-' + tone : ''), text: message });
    root.appendChild(t);
    setTimeout(() => {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, 3400);
  }

  async function api(path, options) {
    const opts = options || {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (adminToken) headers.Authorization = 'Bearer ' + adminToken;
    const res = await fetch(API_BASE + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        if (path !== '/api/admin/login' && path !== '/api/admin/setup') {
          logout();
        }
      }
      throw new Error(data.error || 'حدث خطأ في الاتصال بالخادم');
    }
    return data;
  }

  // Modal helpers
  function openModal(title, bodyNodes) {
    document.getElementById('modal-title').textContent = title;
    const body = document.getElementById('modal-body');
    clear(body);
    bodyNodes.forEach((n) => n && body.appendChild(n));
    document.getElementById('modal-root').classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('modal-root').classList.add('hidden');
  }

  function logout() {
    adminToken = '';
    overviewData = null;
    supportThreads = [];
    supportSelectedUserId = '';
    supportActiveData = null;
    supportDraft = '';
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
    document.getElementById('auth-passcode').value = '';
    document.getElementById('auth-passcode-confirm').value = '';
    checkAdminStatus();
  }

  async function checkAdminStatus() {
    try {
      const status = await api('/api/admin/status');
      needsSetup = Boolean(status.needsSetup);
      const title = document.getElementById('auth-title');
      const sub = document.getElementById('auth-subtitle');
      const confirmWrap = document.getElementById('auth-confirm-wrap');
      const submitBtn = document.getElementById('auth-submit');
      if (needsSetup) {
        title.textContent = 'إعداد كلمة مرور الإدارة';
        sub.textContent = 'هذه أول مرة تُفتح فيها لوحة التحكم. اختر كلمة مرور قوية (6 أحرف على الأقل) لتأمينها.';
        confirmWrap.classList.remove('hidden');
        document.getElementById('auth-passcode-confirm').required = true;
        submitBtn.textContent = 'حفظ كلمة المرور والدخول';
      } else {
        title.textContent = 'تسجيل دخول الإدارة';
        sub.textContent = 'أدخل كلمة مرور الإدارة للمتابعة إلى لوحة التحكم.';
        confirmWrap.classList.add('hidden');
        document.getElementById('auth-passcode-confirm').required = false;
        submitBtn.textContent = 'دخول';
      }
    } catch (err) {
      document.getElementById('auth-error').textContent = err.message;
      document.getElementById('auth-error').classList.remove('hidden');
    }
  }

  async function loadOverview(silent) {
    try {
      overviewData = await api('/api/admin/overview');
      updateNavCounters();
      if (activeView === 'support') {
        await loadSupportThreads(true);
        if (supportSelectedUserId) {
          await loadSupportThread(supportSelectedUserId, true);
        }
      } else {
        renderView();
      }
    } catch (err) {
      if (!silent) showToast(err.message, 'error');
    }
  }

  function updateNavCounters() {
    if (!overviewData) return;
    const depEl = document.getElementById('nav-dep-count');
    const wdEl = document.getElementById('nav-wd-count');
    const supEl = document.getElementById('nav-sup-count');
    const dc = overviewData.stats.pendingDepositsCount;
    const wc = overviewData.stats.pendingWithdrawsCount;
    const sc = overviewData.stats.supportUnreadCount || 0;
    depEl.textContent = String(dc);
    depEl.classList.toggle('hidden', dc === 0);
    wdEl.textContent = String(wc);
    wdEl.classList.toggle('hidden', wc === 0);
    if (supEl) {
      supEl.textContent = String(sc);
      supEl.classList.toggle('hidden', sc === 0);
    }
  }

  async function loadSupportThreads(silent) {
    try {
      const data = await api('/api/admin/support/threads');
      supportThreads = Array.isArray(data.threads) ? data.threads : [];
      if (!supportSelectedUserId && supportThreads.length > 0) {
        supportSelectedUserId = supportThreads[0].userId;
        await loadSupportThread(supportSelectedUserId, true);
        return;
      }
      if (activeView === 'support') {
        renderSupportViewPreserveInput();
      }
    } catch (err) {
      if (!silent) showToast(err.message, 'error');
    }
  }

  async function loadSupportThread(userId, silent) {
    if (!userId) return;
    supportSelectedUserId = userId;
    try {
      const data = await api('/api/admin/support/threads/' + encodeURIComponent(userId));
      supportActiveData = data;
      // Reflect cleared unread locally
      supportThreads = supportThreads.map((t) =>
        t.userId === userId ? Object.assign({}, t, { unreadCount: 0 }) : t
      );
      if (activeView === 'support') {
        renderSupportViewPreserveInput();
      }
    } catch (err) {
      if (!silent) showToast(err.message, 'error');
    }
  }

  function renderSupportViewPreserveInput() {
    const root = document.getElementById('content');
    const activeInput = root.querySelector('#sup-reply-input');
    const hadFocus = activeInput && document.activeElement === activeInput;
    if (activeInput) {
      supportDraft = activeInput.value;
    }
    const prevSearch = root.querySelector('#sup-search-input');
    const searchHadFocus = prevSearch && document.activeElement === prevSearch;
    clear(root);
    renderSupportView(root);
    if (hadFocus) {
      const nextInp = root.querySelector('#sup-reply-input');
      if (nextInp) {
        nextInp.focus();
        nextInp.setSelectionRange(nextInp.value.length, nextInp.value.length);
      }
    } else if (searchHadFocus) {
      const nextSearch = root.querySelector('#sup-search-input');
      if (nextSearch) {
        nextSearch.focus();
        nextSearch.setSelectionRange(nextSearch.value.length, nextSearch.value.length);
      }
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (!document.hidden && adminToken) {
        loadOverview(true);
      }
    }, 3000);
  }

  function setView(view) {
    activeView = view;
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.view === view);
    });
    document.getElementById('breadcrumb').textContent = 'لوحة التحكم / ' + (VIEW_LABELS[view] || view);
    document.getElementById('sidebar').classList.remove('is-open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
    if (view === 'support') {
      renderView();
      loadSupportThreads(false);
    } else {
      renderView();
    }
  }

  // Action Modals
  function openRejectModal(item) {
    const noteInput = el('textarea', { placeholder: 'اكتب سبب الرفض (اختياري)...' });
    const submitBtn = el('button', {
      type: 'button',
      className: 'btn btn-danger',
      text: item.kind === 'withdraw' ? 'رفض وإعادة الرصيد' : 'تأكيد الرفض',
      onClick: async () => {
        submitBtn.disabled = true;
        try {
          await api('/api/admin/requests/' + encodeURIComponent(item.id) + '/reject', {
            method: 'POST',
            body: { note: noteInput.value }
          });
          closeModal();
          showToast(
            item.kind === 'withdraw' ? 'تم رفض السحب وإعادة المبلغ لحساب المستخدم' : 'تم رفض طلب الإيداع',
            'success'
          );
          await loadOverview(true);
        } catch (err) {
          showToast(err.message, 'error');
          submitBtn.disabled = false;
        }
      }
    });

    openModal(item.kind === 'withdraw' ? 'رفض طلب سحب' : 'رفض طلب إيداع', [
      el('p', {
        className: 'section-note',
        text:
          item.kind === 'withdraw'
            ? 'عند رفض طلب السحب سيتم إرجاع ' + formatEGP(item.amount) + ' فوراً إلى حساب المستخدم (' + item.userId + ').'
            : 'عند رفض طلب الإيداع بقيمة ' + formatEGP(item.amount) + ' لن يُضاف أي رصيد لحساب المستخدم (' + item.userId + ').'
      }),
      el('div', { className: 'field' }, [el('label', { text: 'سبب الرفض' }), noteInput]),
      el('div', { className: 'modal-actions' }, [
        el('button', { type: 'button', className: 'btn btn-ghost', text: 'إلغاء', onClick: closeModal }),
        submitBtn
      ])
    ]);
  }

  async function approveRequest(item, btn, unban) {
    btn.disabled = true;
    try {
      await api('/api/admin/requests/' + encodeURIComponent(item.id) + '/approve', {
        method: 'POST',
        body: { unban: Boolean(unban) }
      });
      showToast(
        item.kind === 'deposit'
          ? unban
            ? 'تم قبول الإيداع وإضافة الرصيد وفك الحظر عن الحساب'
            : 'تم قبول الإيداع وإضافة الرصيد تلقائياً'
          : 'تم قبول السحب وتأكيد الخصم',
        'success'
      );
      await loadOverview(true);
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  }

  async function toggleUserBan(user, btn) {
    const nextStatus = user.status === 'banned' ? 'active' : 'banned';
    btn.disabled = true;
    try {
      await api('/api/admin/users/' + encodeURIComponent(user.id), {
        method: 'PATCH',
        body: { status: nextStatus }
      });
      showToast(
        nextStatus === 'banned'
          ? 'تم حظر الحساب وإرسال إشعار للمستخدم (منع اللعب والسحب حتى إيداع جديد)'
          : 'تم فك الحظر عن الحساب وإرسال إشعار للمستخدم',
        nextStatus === 'banned' ? 'info' : 'success'
      );
      await loadOverview(true);
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  }

  function openReceiptModal(dataUrl) {
    if (!dataUrl || !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(dataUrl)) {
      showToast('لا توجد صورة إيصال صالحة لهذا الطلب', 'error');
      return;
    }
    openModal('صورة إيصال التحويل', [
      el('img', { className: 'receipt-img', src: dataUrl, alt: 'إيصال التحويل', referrerpolicy: 'no-referrer' }),
      el('div', { className: 'modal-actions' }, [
        el('button', { type: 'button', className: 'btn btn-secondary', text: 'إغلاق', onClick: closeModal })
      ])
    ]);
  }

  function openBalanceModal(user) {
    const modeSel = el('select', {}, [
      el('option', { value: 'add', text: 'إضافة رصيد (+)' }),
      el('option', { value: 'subtract', text: 'خصم رصيد (-)' }),
      el('option', { value: 'set', text: 'تعيين الرصيد بالضبط (=)' })
    ]);
    const amountInp = el('input', { type: 'number', min: '0', step: '0.01', placeholder: 'مثال: 500' });
    const reasonInp = el('input', { type: 'text', placeholder: 'ملاحظة تظهر للمستخدم (اختياري)' });
    const saveBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      text: 'تنفيذ',
      onClick: async () => {
        saveBtn.disabled = true;
        try {
          await api('/api/admin/users/' + encodeURIComponent(user.id) + '/balance', {
            method: 'POST',
            body: { mode: modeSel.value, amount: Number(amountInp.value), reason: reasonInp.value }
          });
          closeModal();
          showToast('تم تحديث رصيد الحساب بنجاح', 'success');
          await loadOverview(true);
        } catch (err) {
          showToast(err.message, 'error');
          saveBtn.disabled = false;
        }
      }
    });

    openModal('تعديل رصيد: ' + user.id, [
      el('p', { className: 'section-note', text: 'الرصيد الحالي: ' + formatEGP(user.balance) }),
      el('div', { className: 'field' }, [el('label', { text: 'نوع العملية' }), modeSel]),
      el('div', { className: 'field' }, [el('label', { text: 'المبلغ (ج.م)' }), amountInp]),
      el('div', { className: 'field' }, [el('label', { text: 'السبب / ملاحظة' }), reasonInp]),
      el('div', { className: 'modal-actions' }, [
        el('button', { type: 'button', className: 'btn btn-ghost', text: 'إلغاء', onClick: closeModal }),
        saveBtn
      ])
    ]);
  }

  function openEditUserModal(user) {
    const nameInp = el('input', { type: 'text', value: user.name || '' });
    const middleInp = el('input', { type: 'text', value: user.middleName || '' });
    const lastInp = el('input', { type: 'text', value: user.lastName || '' });
    const emailInp = el('input', { type: 'email', value: user.email || '' });
    const cityInp = el('input', { type: 'text', value: user.city || '' });
    const currSel = el('select', {}, ['EGP', 'USD', 'SAR', 'AED', 'EUR'].map((c) => el('option', { value: c, text: c, selected: user.currency === c })));
    const vipSel = el('select', {}, ['VIP 1', 'VIP 2', 'VIP 3', 'VIP 4', 'VIP 5', 'VIP MAX'].map((v) => el('option', { value: v, text: v, selected: user.vipLevel === v })));
    const statusSel = el('select', {}, [
      el('option', { value: 'active', text: 'نشط', selected: user.status === 'active' }),
      el('option', { value: 'banned', text: 'محظور', selected: user.status === 'banned' })
    ]);
    const balInp = el('input', { type: 'number', min: '0', step: '0.01', value: String(user.balance) });
    const passInp = el('input', { type: 'password', placeholder: 'اتركه فارغاً لعدم التغيير', autocomplete: 'new-password' });

    const saveBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      text: 'حفظ التغييرات',
      onClick: async () => {
        saveBtn.disabled = true;
        try {
          const patch = {
            name: nameInp.value,
            middleName: middleInp.value,
            lastName: lastInp.value,
            email: emailInp.value,
            city: cityInp.value,
            currency: currSel.value,
            vipLevel: vipSel.value,
            status: statusSel.value,
            balance: Number(balInp.value)
          };
          if (passInp.value.trim()) patch.newPassword = passInp.value.trim();
          await api('/api/admin/users/' + encodeURIComponent(user.id), {
            method: 'PATCH',
            body: patch
          });
          closeModal();
          showToast('تم حفظ بيانات الحساب', 'success');
          await loadOverview(true);
        } catch (err) {
          showToast(err.message, 'error');
          saveBtn.disabled = false;
        }
      }
    });

    openModal('تعديل الحساب: ' + user.id, [
      el('div', { className: 'form-grid' }, [
        el('div', { className: 'field' }, [el('label', { text: 'الاسم' }), nameInp]),
        el('div', { className: 'field' }, [el('label', { text: 'الاسم الأوسط' }), middleInp]),
        el('div', { className: 'field' }, [el('label', { text: 'اسم العائلة' }), lastInp]),
        el('div', { className: 'field' }, [el('label', { text: 'البريد الإلكتروني' }), emailInp]),
        el('div', { className: 'field' }, [el('label', { text: 'المدينة' }), cityInp]),
        el('div', { className: 'field' }, [el('label', { text: 'العملة' }), currSel]),
        el('div', { className: 'field' }, [el('label', { text: 'مستوى VIP' }), vipSel]),
        el('div', { className: 'field' }, [el('label', { text: 'حالة الحساب' }), statusSel]),
        el('div', { className: 'field' }, [el('label', { text: 'الرصيد (ج.م)' }), balInp]),
        el('div', { className: 'field' }, [el('label', { text: 'كلمة مرور جديدة' }), passInp])
      ]),
      el('div', { className: 'modal-actions' }, [
        el('button', { type: 'button', className: 'btn btn-ghost', text: 'إلغاء', onClick: closeModal }),
        saveBtn
      ])
    ]);
  }

  function openDeleteUserModal(user) {
    const confirmBtn = el('button', {
      type: 'button',
      className: 'btn btn-danger',
      text: 'تأكيد الحذف',
      onClick: async () => {
        confirmBtn.disabled = true;
        try {
          await api('/api/admin/users/' + encodeURIComponent(user.id), { method: 'DELETE' });
          closeModal();
          showToast('تم حذف الحساب نهائياً', 'success');
          await loadOverview(true);
        } catch (err) {
          showToast(err.message, 'error');
          confirmBtn.disabled = false;
        }
      }
    });
    openModal('حذف الحساب', [
      el('p', { className: 'section-note', text: 'هل أنت متأكد من حذف الحساب ' + user.id + ' (' + user.name + ')؟ لا يمكن التراجع عن هذا الإجراء.' }),
      el('div', { className: 'modal-actions' }, [
        el('button', { type: 'button', className: 'btn btn-ghost', text: 'إلغاء', onClick: closeModal }),
        confirmBtn
      ])
    ]);
  }

  // Render helpers
  function buildRequestsTable(items, kind) {
    if (items.length === 0) {
      return el('div', { className: 'empty-state', text: 'لا توجد طلبات مطابقة حالياً.' });
    }
    const rows = items.map((item) => {
      const actions = [];
      if (item.receiptDataUrl) {
        actions.push(
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            text: 'الإيصال',
            onClick: () => openReceiptModal(item.receiptDataUrl)
          })
        );
      }
      if (item.status === 'pending') {
        const approveBtn = el('button', {
          type: 'button',
          className: 'btn btn-success btn-sm',
          text: 'قبول',
          onClick: () => approveRequest(item, approveBtn, false)
        });
        actions.push(approveBtn);
        if (item.kind === 'deposit' && item.userStatus === 'banned') {
          const approveUnbanBtn = el('button', {
            type: 'button',
            className: 'btn btn-primary btn-sm',
            text: 'قبول وفك الحظر',
            onClick: () => approveRequest(item, approveUnbanBtn, true)
          });
          actions.push(approveUnbanBtn);
        }
        actions.push(
          el('button', {
            type: 'button',
            className: 'btn btn-danger btn-sm',
            text: 'رفض',
            onClick: () => openRejectModal(item)
          })
        );
      }
      const userLabel =
        (item.userName || 'لاعب') + (item.userStatus === 'banned' ? ' (محظور)' : '');
      return el('tr', {}, [
        el('td', { className: 'num', text: item.userId }),
        el('td', { text: userLabel }),
        el('td', { text: item.methodName || METHOD_LABELS[item.methodId] || item.methodId }),
        el('td', { className: 'num', text: formatEGP(item.amount) }),
        el('td', { className: 'num', text: item.walletRef || '—' }),
        el('td', { text: formatDate(item.createdAt) }),
        el('td', {}, [
          el('span', { className: 'status-text status-' + item.status, text: STATUS_LABELS[item.status] || item.status })
        ]),
        el('td', {}, [el('div', { className: 'actions-cell' }, actions.length ? actions : [el('span', { className: 'section-note', text: item.adminNote || '—' })])])
      ]);
    });

    return el('div', { className: 'table-wrap' }, [
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', { text: 'ID الحساب' }),
            el('th', { text: 'الاسم' }),
            el('th', { text: 'الوسيلة' }),
            el('th', { text: 'المبلغ' }),
            el('th', { text: kind === 'deposit' ? 'المرسل منه' : 'المحفظة المستلمة' }),
            el('th', { text: 'التاريخ' }),
            el('th', { text: 'الحالة' }),
            el('th', { text: 'إجراء' })
          ])
        ]),
        el('tbody', {}, rows)
      ])
    ]);
  }

  function renderOverview(root) {
    const s = overviewData.stats;
    root.appendChild(
      el('div', { className: 'section-head' }, [
        el('div', {}, [
          el('h1', { className: 'section-title', text: 'نظرة عامة على المنصة' }),
          el('p', { className: 'section-note', text: 'تحديث تلقائي كل 5 ثوانٍ لحالة الطلبات والحسابات.' })
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn-danger',
          text: 'تصفير جميع الأرصدة',
          onClick: () => {
            const btn = el('button', {
              type: 'button',
              className: 'btn btn-danger',
              text: 'نعم، صفّر الكل إلى 0 ج.م',
              onClick: async () => {
                btn.disabled = true;
                try {
                  const res = await api('/api/admin/reset-balances', { method: 'POST' });
                  closeModal();
                  showToast('تم تصفير ' + res.count + ' حساب إلى 0 ج.م', 'success');
                  await loadOverview(true);
                } catch (err) {
                  showToast(err.message, 'error');
                  btn.disabled = false;
                }
              }
            });
            openModal('تصفير جميع أرصدة المنصة', [
              el('p', { className: 'section-note', text: 'سيتم تحويل رصيد كل الحسابات المسجلة إلى 0 ج.م فوراً.' }),
              el('div', { className: 'modal-actions' }, [
                el('button', { type: 'button', className: 'btn btn-ghost', text: 'إلغاء', onClick: closeModal }),
                btn
              ])
            ]);
          }
        })
      ])
    );

    root.appendChild(
      el('div', { className: 'kpi-grid' }, [
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'إجمالي الحسابات' }),
          el('div', { className: 'kpi-value num', text: String(s.usersCount) })
        ]),
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'إجمالي الأرصدة الحالية' }),
          el('div', { className: 'kpi-value num', text: formatEGP(s.totalBalance) })
        ]),
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'طلبات الإيداع المعلقة' }),
          el('div', { className: 'kpi-value num' + (s.pendingDepositsCount > 0 ? ' is-warn' : ''), text: String(s.pendingDepositsCount) })
        ]),
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'طلبات السحب المعلقة' }),
          el('div', { className: 'kpi-value num' + (s.pendingWithdrawsCount > 0 ? ' is-warn' : ''), text: String(s.pendingWithdrawsCount) })
        ]),
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'إجمالي الإيداعات المقبولة' }),
          el('div', { className: 'kpi-value num is-good', text: formatEGP(s.totalDeposits) })
        ]),
        el('div', { className: 'kpi-item' }, [
          el('div', { className: 'kpi-label', text: 'إجمالي السحوبات المكتملة' }),
          el('div', { className: 'kpi-value num is-bad', text: formatEGP(s.totalWithdraws) })
        ])
      ])
    );

    const pendingItems = overviewData.paymentRequests.filter((r) => r.status === 'pending').slice(0, 12);
    root.appendChild(
      el('section', { className: 'surface' }, [
        el('div', { className: 'section-head', style: 'margin-bottom:12px;' }, [
          el('h2', { className: 'section-title', text: 'أحدث الطلبات بانتظار المراجعة' }),
          el('div', { className: 'actions-cell' }, [
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'كل الإيداعات', onClick: () => setView('deposits') }),
            el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'كل السحوبات', onClick: () => setView('withdraws') })
          ])
        ]),
        buildRequestsTable(pendingItems, 'deposit')
      ])
    );
  }

  function renderRequestsView(root, kind) {
    const isDep = kind === 'deposit';
    const currentFilter = isDep ? depFilter : wdFilter;
    const currentSearch = isDep ? depSearch : wdSearch;
    const setFilter = (f) => { if (isDep) depFilter = f; else wdFilter = f; renderView(); };
    const setSearch = (q) => { if (isDep) depSearch = q; else wdSearch = q; renderView(); };

    const q = currentSearch.trim().toLowerCase();
    const list = overviewData.paymentRequests.filter((r) => {
      if (r.kind !== kind) return false;
      if (currentFilter !== 'all' && r.status !== currentFilter) return false;
      if (q && !r.userId.toLowerCase().includes(q) && !(r.walletRef || '').toLowerCase().includes(q) && !(r.userName || '').toLowerCase().includes(q)) return false;
      return true;
    });

    const searchInp = el('input', {
      type: 'search',
      className: 'search-input',
      value: currentSearch,
      placeholder: 'بحث بالـ ID أو رقم المحفظة...',
      onInput: (e) => setSearch(e.target.value)
    });

    const tabs = ['pending', 'completed', 'rejected', 'all'].map((f) =>
      el('button', {
        type: 'button',
        className: 'seg-btn' + (currentFilter === f ? ' is-active' : ''),
        text: f === 'all' ? 'الكل' : STATUS_LABELS[f],
        onClick: () => setFilter(f)
      })
    );

    root.appendChild(
      el('section', { className: 'surface' }, [
        el('div', { className: 'section-head', style: 'margin-bottom:14px;' }, [
          el('h1', { className: 'section-title', text: isDep ? 'طلبات الإيداع' : 'طلبات السحب' }),
          el('div', { className: 'toolbar' }, [
            el('div', { className: 'segmented' }, tabs),
            searchInp
          ])
        ]),
        el('p', {
          className: 'section-note',
          style: 'margin-bottom:12px;',
          text: isDep
            ? 'عند قبول الإيداع يُضاف المبلغ تلقائياً لحساب المستخدم، وعند الرفض لا يُضاف شيء.'
            : 'يُحجز مبلغ السحب أثناء المراجعة؛ عند القبول يتأكد الخصم، وعند الرفض يعود المبلغ فوراً لحساب المستخدم.'
        }),
        buildRequestsTable(list, kind)
      ])
    );
  }

  function renderUsersView(root) {
    const q = userSearch.trim().toLowerCase();
    const list = overviewData.users.filter((u) => {
      if (!q) return true;
      return (
        u.id.toLowerCase().includes(q) ||
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });

    const searchInp = el('input', {
      type: 'search',
      className: 'search-input',
      value: userSearch,
      placeholder: 'بحث بالـ ID أو الاسم أو البريد...',
      onInput: (e) => {
        userSearch = e.target.value;
        renderView();
      }
    });

    const table =
      list.length === 0
        ? el('div', { className: 'empty-state', text: 'لا توجد حسابات مطابقة.' })
        : el('div', { className: 'table-wrap' }, [
            el('table', {}, [
              el('thead', {}, [
                el('tr', {}, [
                  el('th', { text: 'ID' }),
                  el('th', { text: 'الاسم' }),
                  el('th', { text: 'البريد' }),
                  el('th', { text: 'المدينة' }),
                  el('th', { text: 'الرصيد' }),
                  el('th', { text: 'VIP' }),
                  el('th', { text: 'الحالة' }),
                  el('th', { text: 'إجراءات' })
                ])
              ]),
              el(
                'tbody',
                {},
                list.map((u) =>
                  el('tr', {}, [
                    el('td', { className: 'num', text: u.id }),
                    el('td', { text: [u.name, u.lastName].filter(Boolean).join(' ') }),
                    el('td', { text: u.email }),
                    el('td', { text: u.city || '—' }),
                    el('td', { className: 'num', text: formatEGP(u.balance) }),
                    el('td', { text: u.vipLevel }),
                    el('td', {}, [el('span', { className: 'status-text status-' + u.status, text: STATUS_LABELS[u.status] })]),
                    el('td', {}, [
                      el('div', { className: 'actions-cell' }, [
                        (() => {
                          const banBtn = el('button', {
                            type: 'button',
                            className: u.status === 'banned' ? 'btn btn-success btn-sm' : 'btn btn-danger btn-sm',
                            text: u.status === 'banned' ? 'فك الحظر' : 'حظر',
                            onClick: () => toggleUserBan(u, banBtn)
                          });
                          return banBtn;
                        })(),
                        el('button', { type: 'button', className: 'btn btn-primary btn-sm', text: 'رصيد', onClick: () => openBalanceModal(u) }),
                        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', text: 'تعديل', onClick: () => openEditUserModal(u) }),
                        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', text: 'حذف', onClick: () => openDeleteUserModal(u) })
                      ])
                    ])
                  ])
                )
              )
            ])
          ]);

    root.appendChild(
      el('section', { className: 'surface' }, [
        el('div', { className: 'section-head', style: 'margin-bottom:14px;' }, [
          el('h1', { className: 'section-title', text: 'إدارة الحسابات (' + overviewData.users.length + ')' }),
          searchInp
        ]),
        table
      ])
    );
  }

  function renderChargeView(root) {
    const idInp = el('input', { type: 'text', placeholder: 'أدخل ID الحساب (10 أرقام)' });
    const modeSel = el('select', {}, [
      el('option', { value: 'add', text: 'شحن / إضافة رصيد (+)' }),
      el('option', { value: 'subtract', text: 'خصم رصيد (-)' }),
      el('option', { value: 'set', text: 'تعيين الرصيد بالضبط (=)' })
    ]);
    const amountInp = el('input', { type: 'number', min: '0', step: '0.01', placeholder: 'مثال: 400' });
    const reasonInp = el('input', { type: 'text', placeholder: 'ملاحظة للمستخدم (اختياري)' });
    const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', text: 'تنفيذ العملية' });

    const form = el(
      'form',
      {
        className: 'auth-form',
        style: 'max-width:520px;',
        onSubmit: async (e) => {
          e.preventDefault();
          const uid = idInp.value.trim();
          if (!uid) { showToast('أدخل رقم ID الحساب', 'error'); return; }
          submitBtn.disabled = true;
          try {
            const res = await api('/api/admin/users/' + encodeURIComponent(uid) + '/balance', {
              method: 'POST',
              body: { mode: modeSel.value, amount: Number(amountInp.value), reason: reasonInp.value }
            });
            showToast('تم التحديث! الرصيد الجديد: ' + formatEGP(res.user.balance), 'success');
            amountInp.value = '';
            reasonInp.value = '';
            await loadOverview(true);
          } catch (err) {
            showToast(err.message, 'error');
          } finally {
            submitBtn.disabled = false;
          }
        }
      },
      [
        el('div', { className: 'field' }, [el('label', { text: 'معرّف الحساب (ID)' }), idInp]),
        el('div', { className: 'field' }, [el('label', { text: 'نوع العملية' }), modeSel]),
        el('div', { className: 'field' }, [el('label', { text: 'المبلغ (ج.م)' }), amountInp]),
        el('div', { className: 'field' }, [el('label', { text: 'سبب / ملاحظة' }), reasonInp]),
        el('div', {}, [submitBtn])
      ]
    );

    root.appendChild(
      el('section', { className: 'surface' }, [
        el('h1', { className: 'section-title', style: 'margin-bottom:6px;', text: 'شحن أو خصم مباشر بالـ ID' }),
        el('p', { className: 'section-note', style: 'margin-bottom:18px;', text: 'يمكنك شحن أو خصم أو تعديل رصيد أي حساب فوراً باستخدام رقم الـ ID.' }),
        form
      ])
    );
  }

  function renderNotificationsView(root) {
    const userPicker = el('select', {}, [
      el('option', { value: '', text: 'جميع المستخدمين (' + overviewData.users.length + ')' }),
      ...overviewData.users.map((u) =>
        el('option', {
          value: u.id,
          text: u.id + ' — ' + (u.name || 'لاعب') + (u.status === 'banned' ? ' (محظور)' : '')
        })
      )
    ]);
    const targetInp = el('input', { type: 'text', placeholder: 'اتركه فارغاً للإرسال لجميع المستخدمين' });
    userPicker.addEventListener('change', () => {
      targetInp.value = userPicker.value;
    });
    const typeSel = el('select', {}, [
      el('option', { value: 'security', text: 'تنبيه إداري / أمان' }),
      el('option', { value: 'wallet', text: 'المحفظة والرصيد' }),
      el('option', { value: 'game', text: 'الألعاب والعروض' }),
      el('option', { value: 'welcome', text: 'إشعار عام / ترحيب' })
    ]);
    const titleInp = el('input', { type: 'text', required: true, placeholder: 'مثال: تنبيه هام من الإدارة' });
    const bodyInp = el('textarea', { required: true, placeholder: 'اكتب أي رسالة تريد أن تصل للمستخدمين فوراً...' });
    const sendBtn = el('button', { type: 'submit', className: 'btn btn-primary', text: 'إرسال الإشعار الآن' });

    const form = el(
      'form',
      {
        className: 'auth-form',
        style: 'max-width:540px;',
        onSubmit: async (e) => {
          e.preventDefault();
          sendBtn.disabled = true;
          try {
            const res = await api('/api/admin/notifications', {
              method: 'POST',
              body: {
                userId: targetInp.value.trim(),
                type: typeSel.value,
                title: titleInp.value,
                body: bodyInp.value
              }
            });
            showToast('تم إرسال الإشعار بنجاح إلى ' + res.count + ' حساب', 'success');
            titleInp.value = '';
            bodyInp.value = '';
          } catch (err) {
            showToast(err.message, 'error');
          } finally {
            sendBtn.disabled = false;
          }
        }
      },
      [
        el('div', { className: 'field' }, [el('label', { text: 'اختيار سريع للمستلم' }), userPicker]),
        el('div', { className: 'field' }, [el('label', { text: 'أو اكتب ID المستلم مباشرة' }), targetInp]),
        el('div', { className: 'field' }, [el('label', { text: 'نوع الإشعار' }), typeSel]),
        el('div', { className: 'field' }, [el('label', { text: 'العنوان' }), titleInp]),
        el('div', { className: 'field' }, [el('label', { text: 'نص الرسالة' }), bodyInp]),
        el('div', {}, [sendBtn])
      ]
    );

    root.appendChild(
      el('section', { className: 'surface' }, [
        el('h1', { className: 'section-title', style: 'margin-bottom:6px;', text: 'إرسال إشعار فوري للمستخدمين' }),
        el('p', { className: 'section-note', style: 'margin-bottom:18px;', text: 'يصل الإشعار تلقائياً إلى حساب المستخدم في المنصة كتنبيه منبثق بصوت وداخل صفحة الإشعارات خلال ثوانٍ.' }),
        form
      ])
    );
  }

  function renderSettingsView(root) {
    const st = overviewData.settings;
    const minDepInp = el('input', { type: 'number', min: '10', value: String(st.minDeposit) });
    const minWdInp = el('input', { type: 'number', min: '10', value: String(st.minWithdraw) });
    const annInp = el('input', { type: 'text', value: st.announcementText || '', placeholder: 'رسالة تنبيه أعلى المنصة (اختياري)' });
    const maintChk = el('input', { type: 'checkbox' });
    maintChk.checked = Boolean(st.maintenanceMode);

    const walletInputs = {};
    const methodFields = Object.keys(METHOD_LABELS).map((id) => {
      const inp = el('input', { type: 'text', value: (st.walletNumbers && st.walletNumbers[id]) || '' });
      walletInputs[id] = inp;
      return el('div', { className: 'field' }, [el('label', { text: 'رقم ' + METHOD_LABELS[id] }), inp]);
    });

    const saveBtn = el('button', { type: 'submit', className: 'btn btn-primary', text: 'حفظ الإعدادات' });
    const form = el(
      'form',
      {
        className: 'auth-form',
        onSubmit: async (e) => {
          e.preventDefault();
          saveBtn.disabled = true;
          try {
            const walletNumbers = {};
            for (const id of Object.keys(walletInputs)) {
              walletNumbers[id] = walletInputs[id].value.trim();
            }
            await api('/api/admin/settings', {
              method: 'PATCH',
              body: {
                walletNumbers,
                minDeposit: Number(minDepInp.value),
                minWithdraw: Number(minWdInp.value),
                announcementText: annInp.value.trim(),
                maintenanceMode: maintChk.checked
              }
            });
            showToast('تم حفظ إعدادات المنصة بنجاح', 'success');
            await loadOverview(true);
          } catch (err) {
            showToast(err.message, 'error');
          } finally {
            saveBtn.disabled = false;
          }
        }
      },
      [
        el('div', { className: 'form-grid' }, [
          el('div', { className: 'field' }, [el('label', { text: 'أقل إيداع (ج.م)' }), minDepInp]),
          el('div', { className: 'field' }, [el('label', { text: 'أقل سحب (ج.م)' }), minWdInp]),
          ...methodFields
        ]),
        el('div', { className: 'field' }, [el('label', { text: 'رسالة إعلان عامة' }), annInp]),
        el('label', { className: 'checkbox-row' }, [maintChk, el('span', { text: 'تفعيل وضع الصيانة (إيقاف الرهانات مؤقتاً)' })]),
        el('div', {}, [saveBtn])
      ]
    );

    root.appendChild(
      el('section', { className: 'surface' }, [
        el('h1', { className: 'section-title', style: 'margin-bottom:14px;', text: 'إعدادات المنصة ووسائل الدفع' }),
        form
      ])
    );

    const logs = overviewData.auditLogs || [];
    root.appendChild(
      el('section', { className: 'surface' }, [
        el('h2', { className: 'section-title', style: 'margin-bottom:12px;', text: 'سجل عمليات الإدارة' }),
        logs.length === 0
          ? el('div', { className: 'empty-state', text: 'لا توجد عمليات مسجلة بعد.' })
          : el('div', { className: 'table-wrap' }, [
              el('table', {}, [
                el('thead', {}, [
                  el('tr', {}, [
                    el('th', { text: 'العملية' }),
                    el('th', { text: 'الهدف' }),
                    el('th', { text: 'التفاصيل' }),
                    el('th', { text: 'الوقت' })
                  ])
                ]),
                el(
                  'tbody',
                  {},
                  logs.map((l) =>
                    el('tr', {}, [
                      el('td', { text: l.action }),
                      el('td', { className: 'num', text: l.target }),
                      el('td', { text: l.detail }),
                      el('td', { text: formatDate(l.createdAt) })
                    ])
                  )
                )
              ])
            ])
      ])
    );
  }

  function renderSupportView(root) {
    const q = supportSearch.trim().toLowerCase();
    const filteredThreads = supportThreads.filter((t) => {
      if (!q) return true;
      const u = t.user || {};
      return (
        String(t.userId || '').toLowerCase().includes(q) ||
        String(u.name || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(t.lastMessageText || '').toLowerCase().includes(q)
      );
    });

    const searchInput = el('input', {
      id: 'sup-search-input',
      type: 'search',
      className: 'search-input',
      style: 'width:100%;',
      placeholder: 'بحث بالـ ID أو الاسم أو نص الرسالة...',
      value: supportSearch,
      onInput: (e) => {
        supportSearch = e.target.value;
        renderSupportViewPreserveInput();
      }
    });

    const allUsers = overviewData.users || [];
    const newChatSelect = el(
      'select',
      {
        onChange: async (e) => {
          const uid = e.target.value;
          if (!uid) return;
          e.target.value = '';
          supportDraft = '';
          await loadSupportThread(uid, false);
        }
      },
      [
        el('option', { value: '', text: '+ فتح محادثة خاصة مع حساب...' }),
        ...allUsers.map((u) =>
          el('option', {
            value: u.id,
            text: u.name + ' (' + u.id + ')' + (u.status === 'banned' ? ' — محظور' : '')
          })
        )
      ]
    );

    const threadNodes = filteredThreads.map((t) => {
      const u = t.user || {};
      const active = t.userId === supportSelectedUserId;
      return el(
        'button',
        {
          type: 'button',
          className: 'thread-item' + (active ? ' is-active' : ''),
          onClick: async () => {
            supportDraft = '';
            await loadSupportThread(t.userId, false);
            await loadOverview(true);
          }
        },
        [
          el('div', { className: 'thread-top' }, [
            el('span', {
              className: 'thread-name',
              text: (u.name || 'لاعب') + (u.status === 'banned' ? ' (محظور)' : '')
            }),
            t.unreadCount > 0
              ? el('span', { className: 'nav-count', text: String(t.unreadCount) })
              : null
          ]),
          el('div', { className: 'thread-meta' }, [
            el('span', { className: 'num', dir: 'ltr', text: 'ID: ' + t.userId }),
            el('span', {
              className: t.aiPaused ? 'thread-mode-human' : 'thread-mode-ai',
              text: t.aiPaused ? 'رد بشري' : 'AI نشط'
            })
          ]),
          el('div', {
            className: 'thread-preview',
            text: t.lastMessageText || 'لا توجد رسائل بعد'
          })
        ]
      );
    });

    const listPanel = el('section', { className: 'surface support-list-panel' }, [
      el('div', { className: 'section-head', style: 'margin-bottom:4px;' }, [
        el('h1', { className: 'section-title', text: 'محادثات المستخدمين' }),
        el('span', { className: 'section-note', text: filteredThreads.length + ' محادثة' })
      ]),
      searchInput,
      el('div', { className: 'support-new-row' }, [newChatSelect]),
      el(
        'div',
        { className: 'thread-list' },
        threadNodes.length > 0
          ? threadNodes
          : [el('div', { className: 'empty-state', text: 'لا توجد محادثات دعم بعد. يمكنك اختيار حساب من القائمة أعلاه.' })]
      )
    ]);

    let chatPanel;
    if (!supportSelectedUserId || !supportActiveData) {
      chatPanel = el('section', { className: 'surface chat-pane' }, [
        el('div', {
          className: 'empty-state',
          style: 'margin:auto;',
          text: 'اختر محادثة مستخدم من القائمة لعرض الشات المخصص لحسابه والرد عليه بشكل منفرد.'
        })
      ]);
    } else {
      const targetUser = supportActiveData.user || {};
      const thread = supportActiveData.thread || { aiPaused: false };
      const msgs = Array.isArray(supportActiveData.messages) ? supportActiveData.messages : [];

      const toggleAiBtn = el('button', {
        type: 'button',
        className: thread.aiPaused ? 'btn btn-secondary' : 'btn btn-danger',
        text: thread.aiPaused ? 'إعادة تفعيل AI لهذا الحساب' : 'إيقاف AI (رد بشري فقط)',
        onClick: async () => {
          toggleAiBtn.disabled = true;
          try {
            const nextPaused = !thread.aiPaused;
            await api('/api/admin/support/threads/' + encodeURIComponent(supportSelectedUserId) + '/mode', {
              method: 'PATCH',
              body: { aiPaused: nextPaused }
            });
            showToast(
              nextPaused ? 'تم إيقاف AI لهذا المستخدم — الرد بشري فقط' : 'تم تفعيل المساعد الذكي لهذا المستخدم',
              'success'
            );
            await loadSupportThread(supportSelectedUserId, true);
            await loadSupportThreads(true);
          } catch (err) {
            showToast(err.message, 'error');
            toggleAiBtn.disabled = false;
          }
        }
      });

      const msgList = el(
        'div',
        { className: 'chat-messages' },
        msgs.length === 0
          ? [el('div', { className: 'empty-state', text: 'لا توجد رسائل في هذه المحادثة الخاصة بعد.' })]
          : msgs.map((m) => {
              const cls = m.sender === 'admin' ? 'is-admin' : m.sender === 'ai' ? 'is-ai' : 'is-user';
              const label =
                m.sender === 'admin'
                  ? 'الإدارة (أنت)'
                  : m.sender === 'ai'
                    ? 'مساعد الدعم الذكي'
                    : (targetUser.name || 'المستخدم');
              return el('div', { className: 'msg-wrap ' + cls }, [
                el('span', { className: 'msg-sender ' + cls, text: label }),
                el('div', { className: 'msg-bubble ' + cls, text: m.text }),
                el('span', { className: 'msg-time', text: m.timeLabel || formatDate(m.createdAt) })
              ]);
            })
      );

      const replyInput = el('textarea', {
        id: 'sup-reply-input',
        placeholder: 'اكتب ردك الخاص لـ ' + (targetUser.name || supportSelectedUserId) + ' فقط...',
        maxlength: '1000',
        onInput: (e) => {
          supportDraft = e.target.value;
        }
      });
      replyInput.value = supportDraft;

      const sendBtn = el('button', { type: 'submit', className: 'btn btn-primary', text: 'إرسال الرد' });

      const composer = el(
        'form',
        {
          className: 'chat-composer',
          onSubmit: async (e) => {
            e.preventDefault();
            const text = replyInput.value.trim();
            if (!text) return;
            sendBtn.disabled = true;
            try {
              const res = await api('/api/admin/support/threads/' + encodeURIComponent(supportSelectedUserId) + '/reply', {
                method: 'POST',
                body: { text }
              });
              supportDraft = '';
              supportActiveData = res;
              showToast('تم إرسال الرد للحساب ' + supportSelectedUserId + ' وإيقاف AI لهذه المحادثة', 'success');
              await loadSupportThreads(true);
              await loadOverview(true);
              renderSupportViewPreserveInput();
            } catch (err) {
              showToast(err.message, 'error');
              sendBtn.disabled = false;
            }
          }
        },
        [
          el('div', {
            className: 'section-note',
            text:
              'هذه الرسالة تُرسل لهذا الحساب فقط (ID: ' +
              supportSelectedUserId +
              ') ولن تصل لأي مستخدم آخر، وسيُوقف AI تلقائياً في هذه المحادثة.'
          }),
          el('div', { className: 'chat-composer-row' }, [replyInput, sendBtn])
        ]
      );

      replyInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          composer.requestSubmit();
        }
      });

      chatPanel = el('section', { className: 'surface chat-pane' }, [
        el('div', { className: 'chat-head' }, [
          el('div', { className: 'chat-head-info' }, [
            el('div', {
              className: 'section-title',
              text: (targetUser.name || 'لاعب') + (targetUser.status === 'banned' ? ' — محظور' : '')
            }),
            el('div', {
              className: 'section-note num',
              text:
                'ID: ' +
                supportSelectedUserId +
                '  |  الرصيد: ' +
                formatEGP(targetUser.balance || 0) +
                '  |  الوضع: ' +
                (thread.aiPaused ? 'رد بشري مباشر' : 'AI نشط')
            })
          ]),
          toggleAiBtn
        ]),
        msgList,
        composer
      ]);

      // Scroll messages pane to bottom after mount
      setTimeout(() => {
        msgList.scrollTop = msgList.scrollHeight;
      }, 0);
    }

    root.appendChild(el('div', { className: 'support-layout' }, [listPanel, chatPanel]));
  }

  function renderView() {
    if (!overviewData) return;
    const root = document.getElementById('content');
    clear(root);
    if (activeView === 'overview') renderOverview(root);
    else if (activeView === 'deposits') renderRequestsView(root, 'deposit');
    else if (activeView === 'withdraws') renderRequestsView(root, 'withdraw');
    else if (activeView === 'users') renderUsersView(root);
    else if (activeView === 'charge') renderChargeView(root);
    else if (activeView === 'notifications') renderNotificationsView(root);
    else if (activeView === 'support') renderSupportView(root);
    else if (activeView === 'settings') renderSettingsView(root);
  }

  // Event bindings
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('auth-error');
    const pass = document.getElementById('auth-passcode').value;
    const confirm = document.getElementById('auth-passcode-confirm').value;
    const btn = document.getElementById('auth-submit');
    errEl.classList.add('hidden');

    if (needsSetup) {
      if (pass.length < 6) {
        errEl.textContent = 'كلمة المرور يجب ألا تقل عن 6 أحرف';
        errEl.classList.remove('hidden');
        return;
      }
      if (pass !== confirm) {
        errEl.textContent = 'كلمتا المرور غير متطابقتين';
        errEl.classList.remove('hidden');
        return;
      }
    }

    btn.disabled = true;
    try {
      const endpoint = needsSetup ? '/api/admin/setup' : '/api/admin/login';
      const res = await api(endpoint, { method: 'POST', body: { passcode: pass } });
      adminToken = res.token;
      document.getElementById('auth-screen').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      setView('overview');
      await loadOverview(false);
      startPolling();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  document.getElementById('refresh-btn').addEventListener('click', () => loadOverview(false));
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', closeModal);

  document.getElementById('menu-toggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('is-open');
    document.getElementById('sidebar-backdrop').classList.toggle('hidden');
  });
  document.getElementById('sidebar-backdrop').addEventListener('click', () => {
    document.getElementById('sidebar').classList.remove('is-open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  });

  checkAdminStatus();
})();
