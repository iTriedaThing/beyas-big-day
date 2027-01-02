import {normalizeInvitationId} from './enrollment.js';

const RESET_LINK_ERROR = 'This sign-in or reset link is invalid or expired. Request a new password reset email.';

function isClientRejection(status) {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

// Consume secrets immediately; budget anchors such as #expenses are left alone.
export function takeAuthRedirect(location, history) {
  const url = new URL(location.href);
  const parameters = new URLSearchParams(url.hash.slice(1));
  const keys = ['access_token', 'refresh_token', 'type', 'error', 'error_code', 'error_description'];
  const hasCode = url.searchParams.has('code');
  const hasError = url.searchParams.has('error') || url.searchParams.has('error_code');
  if (!hasCode && !hasError && !keys.some(key => parameters.has(key))) return null;
  if (hasCode || hasError) parameters.set('error', 'unsupported_or_expired_link');
  for (const key of ['code', 'error', 'error_code', 'error_description']) url.searchParams.delete(key);
  url.hash = '';
  history.replaceState(null, '', url.pathname + url.search);
  return parameters;
}

export class Api {
  constructor(config, storage = sessionStorage, fetcher = globalThis.fetch.bind(globalThis)) {
    this.url = config.supabaseUrl.replace(/\/$/, '');
    this.key = config.publishableKey;
    this.storage = storage;
    this.fetcher = fetcher;
    this.prefix = `wedding:${this.url}:`;
    this.session = JSON.parse(storage.getItem(this.prefix + 'session') || 'null');
    this.pendingRequests = new Map();
  }
  setSession(session) {
    this.session = session;
    if (session) this.storage.setItem(this.prefix + 'session', JSON.stringify(session));
    else this.storage.removeItem(this.prefix + 'session');
    this.onSession?.();
  }
  async auth(path, body, { method = 'POST', accessToken } = {}) {
    const token = accessToken || (path === 'logout' ? this.session?.access_token : null);
    const res = await this.fetcher(`${this.url}/auth/v1/${path}`, {
      method, headers: { apikey: this.key, 'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(result.msg || result.error_description || result.message || 'Sign-in request failed.');
      error.status = res.status;
      error.code = result.error_code || res.headers.get('x-sb-error-code');
      throw error;
    }
    return result;
  }
  async signIn(email, password) {
    const s = await this.auth('token?grant_type=password', { email, password });
    this.setSession({ ...s, expires_at: Math.floor(Date.now() / 1000) + s.expires_in });
  }
  async registerInvited(email, password, invitation, returnUrl) {
    const id = normalizeInvitationId(invitation);
    if (!id) throw new Error('Open your invitation link to create an account.');
    const address = email.trim().toLowerCase();

    let eligible;
    try {
      const response = await this.fetcher(`${this.url}/rest/v1/rpc/check_planner_signup`, {
        method: 'POST', headers: {apikey: this.key, 'Content-Type': 'application/json'},
        body: JSON.stringify({invitation: id, email: address}), signal: AbortSignal.timeout(20000),
      });
      if (response.ok) eligible = await response.json();
    } catch {
      // Validation must succeed before the browser sends a password to Auth.
    }
    if (eligible === false) throw new Error('Please use the email address that received this invitation.');
    if (eligible !== true) throw new Error('Couldn’t check your invitation. Please try again.');

    try {
      await this.auth(`signup?redirect_to=${encodeURIComponent(returnUrl)}`, {
        email: address, password, data: {planner_invitation: id},
      });
    } catch (error) {
      if (['user_already_exists', 'email_exists'].includes(error.code)) return;
      if (error.code === 'weak_password') throw error;
      if (error.status === 403) throw new Error('This invitation is unavailable. Reopen your invitation link or ask the sender for a fresh one.');
      throw new Error('Couldn’t complete the signup request. Please try again.');
    }
  }
  async requestPasswordReset(email, returnUrl) {
    await this.auth(`recover?redirect_to=${encodeURIComponent(returnUrl)}`, { email });
  }
  async acceptAuthRedirect(parameters) {
    const accessToken = parameters.get('access_token');
    const refreshToken = parameters.get('refresh_token');
    const expiresIn = Number(parameters.get('expires_in'));
    const type = parameters.get('type');
    if (parameters.has('error') || !accessToken || !refreshToken || !Number.isInteger(expiresIn)
      || expiresIn <= 0 || expiresIn > 86400 || !['recovery', 'invite', 'signup', 'magiclink'].includes(type)) {
      throw new Error(RESET_LINK_ERROR);
    }
    let user;
    try { user = await this.auth('user', undefined, { method: 'GET', accessToken }); }
    catch (error) {
      if (isClientRejection(error.status)) throw new Error(RESET_LINK_ERROR);
      throw new Error('Could not verify the email link. Check your connection and reopen the link.');
    }
    if (!user?.id) throw new Error(RESET_LINK_ERROR);
    this.setSession({ user, access_token: accessToken, refresh_token: refreshToken,
      expires_at: Math.floor(Date.now() / 1000) + expiresIn, recovery: type === 'recovery' || type === 'invite' });
  }
  async updatePassword(password) {
    if (!this.session) throw new Error('Open a fresh password reset link before choosing a password.');
    const userId = this.session.user.id;
    if (this.session.expires_at < Date.now() / 1000 + 60) await this.refresh();
    const accessToken = this.#accessTokenFor(userId);
    const user = await this.auth('user', { password }, { method: 'PUT', accessToken });
    if (this.session?.access_token === accessToken) this.setSession({ ...this.session, user, recovery: false });
  }
  async refresh() {
    if (!this.session) throw new Error('Sign in to continue.');
    if (!this.refreshing) this.refreshing = (async () => {
      const originalToken = this.session?.refresh_token;
      try {
        const s = await this.auth('token?grant_type=refresh_token', { refresh_token: originalToken });
        if (this.session?.refresh_token === originalToken) this.setSession({ ...s, recovery: !!this.session.recovery, expires_at: Math.floor(Date.now() / 1000) + s.expires_in });
      } catch (error) {
        // Auth can report a conflict when another client is renewing the same session.
        if (isClientRejection(error.status) && error.status !== 409 && this.session?.refresh_token === originalToken) {
          this.setSession(null);
        }
        throw error;
      } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }
  async signOut() {
    const accessToken=this.session?.access_token;
    this.setSession(null);
    if (accessToken) await this.auth('logout', {}, {accessToken});
  }
  #accessTokenFor(userId) {
    if (this.session?.user.id !== userId) throw new Error('The signed-in account changed. Reopen the planner and try again.');
    return this.session.access_token;
  }
  async #authenticatedFetch(path, options, {retry, timeoutMs}) {
    if (!this.session) throw new Error('Sign in to continue.');
    const userId = this.session.user.id;
    const send = token => this.fetcher(this.url + path, {
      ...options,
      headers: {...options.headers, apikey: this.key, Authorization: `Bearer ${token}`},
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (this.session.expires_at < Date.now() / 1000 + 60) await this.refresh();
    const token = this.#accessTokenFor(userId);
    const res = await send(token);
    if (res.status !== 401 || !retry) return res;
    // A concurrent request may have renewed the token while this one was in flight.
    if (this.#accessTokenFor(userId) === token) await this.refresh();
    return send(this.#accessTokenFor(userId));
  }
  async request(path, { method = 'GET', body, prefer = 'return=representation', retry = true } = {}) {
    const res = await this.#authenticatedFetch(`/rest/v1/${path}`, {
      method, headers: {'Content-Type': 'application/json', Prefer: prefer}, body: JSON.stringify(body),
    }, {retry, timeoutMs: 20000});
    const result = await res.json().catch(() => null);
    if (!res.ok) {
      const error = new Error(result?.message || `Request failed (${res.status}).`);
      error.code = result?.code;
      // Only a rejection from the data endpoint can discard a saved operation.
      error.discardPending = isClientRejection(res.status) && res.status !== 401;
      throw error;
    }
    return result;
  }
  async sendInvitation(id, resend = false) {
    const response = await this.#authenticatedFetch('/functions/v1/send-invitation', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({id,resend}),
    }, {retry:true, timeoutMs:30000});
    const result = await response.json().catch(() => null);
    if (response.ok) return result?.status || 'unknown';
    if (response.status === 401) return 'unauthorized';
    if (response.status === 403) return 'unavailable';
    if (response.status === 400 && result?.status === 'invalid') return 'invalid';
    if (response.status === 503) {
      // Older deployments returned "unavailable" for every missing setting.
      if (result?.status === 'unavailable') return 'missing_config';
      const failures = ['missing_backend','missing_provider_key','missing_sender','auth_unavailable','claim_failed'];
      if (failures.includes(result?.status)) return result.status;
    }
    return 'unknown';
  }
  get pendingKey() { return this.prefix + 'pending:' + this.session?.user.id; }
  get pending() { return JSON.parse(this.storage.getItem(this.pendingKey) || 'null'); }
  discardPending() {
    this.storage.removeItem(this.pendingKey);
    this.pendingRequests.delete(this.pendingKey);
  }
  async mutate(operation) {
    if (!this.session) throw new Error('Sign in to continue.');
    if (this.pending) throw new Error('Resolve the pending save with “Retry pending save” first.');
    this.storage.setItem(this.pendingKey, JSON.stringify(operation));
    return this.retryPending();
  }
  async retryPending() {
    const key = this.pendingKey;
    if (this.pendingRequests.has(key)) return this.pendingRequests.get(key).request;
    const op = this.pending;
    if (!op) return;
    const attempt = {};
    this.pendingRequests.set(key, attempt);
    attempt.request = this.#submitPending(key, op, attempt);
    return attempt.request;
  }
  async #submitPending(key, op, attempt) {
    // A grant refresh can discard this save while its response is in flight.
    // Only the attempt still owning the queue can clear a stored payload.
    const isCurrent = () => this.pendingRequests.get(key) === attempt;
    try {
      const result = await this.request(op.path, op.options);
      if (isCurrent()) this.storage.removeItem(key);
      if (op.options.method === 'PATCH' && result.length === 0) throw new Error('Someone changed this record. Reopen it and review the latest values.');
      return result;
    } catch (error) {
      if (isCurrent() && error.discardPending) this.storage.removeItem(key);
      throw error;
    } finally {
      if (isCurrent()) this.pendingRequests.delete(key);
    }
  }
  async snapshot(wedding) { return this.request('rpc/budget_snapshot', { method: 'POST', body: { w: wedding } }); }
  async removeArchiveFile(bucket,path) {
    if (!['vendor-photos','menu-photos','inventory-photos'].includes(bucket)) throw new Error('Unknown picture bucket.');
    const response=await this.#authenticatedFetch('/storage/v1/object/'+bucket,{
      method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[path]})
    },{retry:true,timeoutMs:30000});
    if (!response.ok) throw new Error('Picture cleanup failed.');
  }
  async photo(path, {file, retry = true, bucket = 'vendor-photos'} = {}) {
    if (!['vendor-photos', 'menu-photos', 'inventory-photos'].includes(bucket)) throw new Error('Unsupported photo bucket.');
    const objectPath = path.split('/').map(encodeURIComponent).join('/');
    const endpoint = `/storage/v1/object/${file ? '' : 'authenticated/'}${bucket}/${objectPath}`;
    const options = file
      ? {method: 'POST', headers: {'Content-Type': file.type, 'x-upsert': bucket==='inventory-photos'?'false':'true'}, body: file}
      : {method: 'GET'};
    const res = await this.#authenticatedFetch(endpoint, options, {retry, timeoutMs: 30000});
    if (!res.ok) {
      const error = await res.json().catch(() => null);
      throw new Error(error?.message || 'Photo could not be loaded or uploaded. Try again.');
    }
    return file ? res.json() : res.blob();
  }
}

// Supabase's documented Phoenix JSON protocol, with polling as a fallback.
export function realtimeTables(snapshot) {
  const tables = ['weddings', 'wedding_members', 'categories', 'expenses', 'vendors', 'quotes', 'payments', 'installments', 'contract_amendments'];
  if (Array.isArray(snapshot?.inventory)) tables.push('inventory_changes');
  if (snapshot?.planner_ready) tables.push('invitations','guests','tasks');
  if (snapshot?.feedback_ready) tables.push('events','vendor_photos');
  if (snapshot?.itinerary_ready) tables.push('itinerary_items');
  if (snapshot?.seating_ready) tables.push('seating_changes');
  if (snapshot?.reception_layout) tables.push('reception_layout_changes');
  if (snapshot?.menu_ready) tables.push('menu_courses','menu_options','guest_meals');
  if (snapshot?.comparison_ready) tables.push('comparison_lists','comparison_criteria','comparison_options','comparison_answers');
  return tables;
}
export function subscribe(api, wedding, onChange, onStatus, tables = realtimeTables()) {
  const bindings = tables.map(table => ({
    event: '*', schema: 'public', table, filter: `${table === 'weddings' ? 'id' : 'wedding_id'}=eq.${wedding}`,
  }));
  let closed = false, reconnect, disconnect;
  function connect() {
    if (closed || !api.session) return;
    let ref = 0, joined = false, subscribed = false, ready = false;
    let socket, heartbeat, pendingHeartbeat, timeout, ended = false;
    disconnect = () => {
      if (ended) return;
      ended = true;
      clearInterval(heartbeat);
      clearTimeout(timeout);
      socket?.close();
      if (!closed) {
        onStatus(false);
        reconnect = setTimeout(connect, 5000);
      }
    };
    try {
      socket = new WebSocket(`${api.url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(api.key)}&vsn=1.0.0`);
    } catch {
      disconnect();
      return;
    }
    timeout = setTimeout(disconnect, 15000);
    const send = (topic, event, payload) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ topic, event, payload, ref: String(++ref), join_ref: topic === 'phoenix' ? null : '1' }));
    socket.onopen = () => {
      if (ended || !api.session) return;
      send('realtime:budget', 'phx_join', { access_token: api.session.access_token,
        config: { broadcast: { self: false }, presence: { key: '' }, postgres_changes: bindings } });
      heartbeat = setInterval(() => {
        pendingHeartbeat = String(ref + 1);
        timeout = setTimeout(disconnect, 10000);
        send('phoenix', 'heartbeat', {});
      }, 25000);
    };
    socket.onmessage = e => {
      if (ended) return;
      let message;
      try { message = JSON.parse(e.data); } catch { return disconnect(); }
      const {event, payload, ref: reply} = message;
      if (event === 'postgres_changes') return onChange();
      if (event === 'phx_error' || event === 'phx_close') return disconnect();
      if (event === 'phx_reply' && reply === '1') {
        const accepted = payload?.response?.postgres_changes;
        if (payload?.status !== 'ok' || !Array.isArray(accepted) ||
            !bindings.every(b => accepted.some(a => a.schema === b.schema && a.table === b.table &&
              a.event === b.event && (a.filter === undefined || a.filter === b.filter)))) return disconnect();
        joined = true;
      }
      if (event === 'system') {
        if (payload?.status !== 'ok') return disconnect();
        if (payload.extension === 'postgres_changes') subscribed = true;
      }
      if (joined && subscribed && !ready) {
        ready = true;
        clearTimeout(timeout);
        onStatus(true);
      }
      if (event === 'phx_reply' && pendingHeartbeat && reply === pendingHeartbeat) {
        if (payload?.status !== 'ok') return disconnect();
        pendingHeartbeat = undefined;
        clearTimeout(timeout);
      }
    };
    socket.onerror = socket.onclose = disconnect;
  }
  connect();
  return () => { closed = true; clearTimeout(reconnect); disconnect?.(); };
}
