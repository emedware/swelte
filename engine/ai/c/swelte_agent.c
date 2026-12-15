// `swelte_agent` C glue — see swelte_agent.h for the contract.
//
// The runtime-handle table, budget clock and diagnostic discipline live in
// the shared engine (`@swelte/qjs` `swelte_qjs.c`, its own archive and
// mutex). This file is the AI consumer's own archive: agent programs are
// async (top-level await allowed); bindings arrive as a V-owned JSON table;
// the V host — not C — authorizes every native call. No I/O globals are
// ever registered: bindings are the only bridge to the native side.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <pthread.h>

#include "quickjs.h"
#include "swelte_agent.h"
#include "swelte_qjs.h"

typedef struct {
    int calls;
    int max_calls;
} swelte_agent_host;

static void swelte_agent_copy_diagnostic(JSContext *ctx, JSValueConst value,
                                         char *buf, int cap) {
    if (!buf || cap < 2 || JS_IsUndefined(value) || JS_IsNull(value)) return;
    JSValue stack = JS_IsObject(value) ? JS_GetPropertyStr(ctx, value, "stack") : JS_UNDEFINED;
    size_t len = 0;
    const char *text = JS_ToCStringLen(ctx, &len, value);
    size_t count = 0;
    if (text) {
        count = len < (size_t)(cap - 1) ? len : (size_t)(cap - 1);
        while (count < len && count > 0 && ((unsigned char)text[count] & 0xc0) == 0x80) count--;
        memcpy(buf, text, count);
        buf[count] = 0;
        JS_FreeCString(ctx, text);
    }
    if (count < (size_t)(cap - 2) && !JS_IsException(stack) && !JS_IsUndefined(stack)) {
        text = JS_ToCStringLen(ctx, &len, stack);
        if (text) {
            buf[count++] = '\n';
            size_t remaining = (size_t)(cap - 1) - count;
            size_t extra = len < remaining ? len : remaining;
            while (extra < len && extra > 0 && ((unsigned char)text[extra] & 0xc0) == 0x80) extra--;
            memcpy(buf + count, text, extra);
            buf[count + extra] = 0;
            JS_FreeCString(ctx, text);
        }
    }
    JS_FreeValue(ctx, stack);
}

// Map a JS failure to a return code: -6 when the engine reports
// out-of-memory (mirrors the render glue), -5 on interruption, else -1.
static int swelte_agent_fail_code(JSContext *ctx, JSValueConst err,
                                  swelte_qjs_budget *budget) {
    if (budget->interrupted)
        return -5;
    int rc = -1;
    size_t len = 0;
    const char *text = JS_ToCStringLen(ctx, &len, err);
    if (text) {
        if (strstr(text, "out of memory"))
            rc = -6;
        JS_FreeCString(ctx, text);
    }
    return rc;
}

// Binding table: parsed from V-owned `bindings_json`. C keeps only names +
// count; arg schemas and side-effect flags stay on the V side, which
// validates every call before it runs.
#define SWELTE_AGENT_MAX_BINDINGS 64
#define SWELTE_AGENT_MAX_NAME 128

// One selected binding: `tool` is the dotted dispatcher name (plus the
// call `alias`, a JS-safe identifier the program actually calls).
// `source` selects the host policy family (`native` today, `mcp:*`
// tomorrow); unknown sources never dispatch. Malformed entries fail the
// whole table closed (-3); aliases must be unique, JS-safe and bound to a
// selected tool.
typedef struct {
    char tool[SWELTE_AGENT_MAX_NAME];
    char alias[SWELTE_AGENT_MAX_NAME];
    char source[SWELTE_AGENT_MAX_NAME];
} swelte_agent_binding;

typedef struct {
    swelte_agent_binding items[SWELTE_AGENT_MAX_BINDINGS];
    int count;
} swelte_agent_bindings;

// Selected-source mapping (design: frozen alias -> source/tool identity).
// Each entry: {"alias": JS-safe callable, "tool": dotted dispatch name,
//   "source": host family (native today)}. Unknown sources, duplicate
// aliases, non-identifier aliases, or missing/empty fields fail closed.
static int swelte_agent_is_ident(const char *s) {
    if (!s || !*s) return 0;
    if (!((*s >= 'A' && *s <= 'Z') || (*s >= 'a' && *s <= 'z') || *s == '_' || *s == '$')) return 0;
    for (s++; *s; s++) {
        if (!((*s >= 'A' && *s <= 'Z') || (*s >= 'a' && *s <= 'z') || (*s >= '0' && *s <= '9') || *s == '_' || *s == '$')) return 0;
    }
    return 1;
}
static int swelte_agent_field(const char *json, int len, int *pos, const char *key, char *out, int cap) {
    int klen = (int)strlen(key);
    int i = *pos;
    while (i + klen + 2 <= len) {
        if (json[i] == '"' && memcmp(json + i + 1, key, (size_t)klen) == 0 && json[i + 1 + klen] == '"') {
            int j = i + 1 + klen + 1;
            while (j < len && (json[j] == ' ' || json[j] == '\t' || json[j] == '\n' || json[j] == '\r' || json[j] == ':')) j++;
            if (j >= len || json[j] != '"') return -1;
            j++;
            int n = 0;
            while (j < len && json[j] != '"' && n < cap - 1) {
                if (json[j] == '\\' && j + 1 < len) { j++; if (n < cap - 1) out[n++] = json[j++]; }
                else out[n++] = json[j++];
            }
            if (j >= len || json[j] != '"' || n == 0) return -1;
            out[n] = 0;
            *pos = j + 1;
            return 0;
        }
        i++;
    }
    return 1;
}
static int swelte_agent_parse_bindings(const char *json, int json_len, swelte_agent_bindings *out) {
    out->count = 0;
    if (!json || json_len <= 0) return 0;
    int i = 0;
    while (i < json_len && (json[i] == ' ' || json[i] == '\t' || json[i] == '\n' || json[i] == '\r')) i++;
    if (i < json_len && json[i] == '[') i++;
    for (;;) {
        while (i < json_len && (json[i] == ' ' || json[i] == '\t' || json[i] == '\n' || json[i] == '\r' || json[i] == ',')) i++;
        if (i >= json_len) break;
        if (json[i] == ']') break;
        if (json[i] != '{') return -3;
        int e = i + 1;
        int depth = 1;
        while (e < json_len && depth > 0) { if (json[e] == '{') depth++; else if (json[e] == '}') depth--; e++; }
        if (depth != 0) return -3;
        int elen = e - i;
        if (out->count >= SWELTE_AGENT_MAX_BINDINGS) return -3;
        swelte_agent_binding *b = &out->items[out->count];
        char alias[SWELTE_AGENT_MAX_NAME] = {0};
        char tool[SWELTE_AGENT_MAX_NAME] = {0};
        char source[SWELTE_AGENT_MAX_NAME] = {0};
        int p0 = 0;
        if (swelte_agent_field(json + i, elen, &p0, "alias", alias, sizeof(alias)) != 0) return -3;
        if (swelte_agent_field(json + i, elen, &p0, "tool", tool, sizeof(tool)) != 0) return -3;
        int ps = 0;
        int has_source = swelte_agent_field(json + i, elen, &ps, "source", source, sizeof(source));
        if (has_source != 0) { strncpy(source, "native", sizeof(source) - 1); }
        if (has_source != 0 && has_source != 1) return -3;
        if (!swelte_agent_is_ident(alias)) return -3;
        if (tool[0] == 0 || source[0] == 0) return -3;
        if (strcmp(source, "native") != 0 && !(strncmp(source, "mcp:", 4) == 0 && source[4] != 0)) return -3;
        for (int k = 0; k < out->count; k++) { if (strcmp(out->items[k].alias, alias) == 0) return -3; }
        memcpy(b->tool, tool, sizeof(b->tool));
        memcpy(b->alias, alias, sizeof(b->alias));
        memcpy(b->source, source, sizeof(b->source));
        out->count++;
        i = e;
    }
    return 0;
}
// ---- Host-driven lifecycle state (design §Decisions) ----
//
// One-shot `swelte_agent_eval` keeps its contract (bindings reject without
// a host). Programmatic dispatch uses start/poll/settle/dispose: each
// binding call creates an owned promise + a bounded JSON request keyed by
// (eval, call). Only the owning thread enters QuickJS; V dispatches with
// no JS on the stack, then settles. Out-of-order and delayed settlement
// are natural (per-call promises); stale handles (disposed/reused slots,
// wrong generation) fail closed with -8 and never touch a live context.
#define SWELTE_AGENT_MAX_EVALS 16
#define SWELTE_AGENT_MAX_PENDING 256
#define SWELTE_AGENT_MAX_REQ_B 65536

typedef struct {
    int id;
    int binding;
    int settled;
    // Set the first time poll hands this call to the host. Poll returns the
    // oldest open call that has NOT been handed out yet, so the host can
    // drain several concurrent requests (e.g. Promise.all) and dispatch
    // them in parallel, settling out of order. A serial host that settles
    // before polling again observes the same ordering as before.
    int handed_out;
    char *args_json;
    JSValue resolve;
    JSValue reject;
} swelte_agent_pending;

typedef struct {
    int live;
    unsigned generation;
    pthread_t owner;
    int has_owner;
    int rt_handle;
    JSContext *ctx;
    JSValue root;
    int has_root;
    swelte_qjs_budget budget;
    swelte_agent_bindings bindings;
    int hostless;
    int calls;
    int max_calls;
    int max_result_b;
    int next_call;
    swelte_agent_pending pending[SWELTE_AGENT_MAX_PENDING];
    int done;
    int failed;
    char *final_json;
    int final_len;
} swelte_agent_eval_state;

static pthread_mutex_t swelte_agent_mu = PTHREAD_MUTEX_INITIALIZER;
static swelte_agent_eval_state swelte_agent_evals[SWELTE_AGENT_MAX_EVALS];
static unsigned swelte_agent_gen = 1;

static void swelte_agent_clear(char *buf, int cap) {
    if (buf && cap > 0)
        buf[0] = 0;
}

static int swelte_agent_handle_for(int slot, unsigned gen) {
    return (int)(gen * (unsigned)SWELTE_AGENT_MAX_EVALS + (unsigned)slot + 1u);
}

static swelte_agent_eval_state *swelte_agent_lookup(int handle) {
    if (handle <= 0)
        return NULL;
    int slot = (handle - 1) % SWELTE_AGENT_MAX_EVALS;
    unsigned gen = (unsigned)((handle - 1) / SWELTE_AGENT_MAX_EVALS);
    pthread_mutex_lock(&swelte_agent_mu);
    swelte_agent_eval_state *e = &swelte_agent_evals[slot];
    int ok = e->live && e->generation == gen;
    pthread_mutex_unlock(&swelte_agent_mu);
    return ok ? e : NULL;
}

static int swelte_agent_check_owner(swelte_agent_eval_state *e, char *diag, int cap) {
    if (!e->has_owner || !pthread_equal(e->owner, pthread_self())) {
        if (diag && cap > 1)
            snprintf(diag, (size_t)cap, "agent: evaluation owned by another thread");
        return -1;
    }
    return 0;
}

static int swelte_agent_expired(swelte_agent_eval_state *e) {
    if (e->budget.timeout_ms <= 0)
        return 0;
    if (swelte_qjs_now_ms() - e->budget.start_ms >= (uint64_t)e->budget.timeout_ms) {
        e->budget.interrupted = 1;
        return 1;
    }
    return 0;
}

static void swelte_agent_free_call(JSContext *ctx, swelte_agent_pending *p) {
    free(p->args_json);
    p->args_json = NULL;
    JS_FreeValue(ctx, p->resolve);
    JS_FreeValue(ctx, p->reject);
    p->settled = 1;
}
// ---- Hosted binding call: queue an owned request, return a promise ----
static void swelte_agent_escape_json(const char *s, char *out, size_t cap) {
    size_t n = 0;
    for (; *s && n + 6 < cap; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') {
            out[n++] = '\\';
            out[n++] = (char)c;
        } else if (c < 0x20) {
            if (n + 7 >= cap)
                break;
            snprintf(out + n, 7, "\\u%04x", c);
            n += 6;
        } else {
            out[n++] = (char)c;
        }
    }
    out[n] = 0;
}

static JSValue swelte_agent_call_hosted(JSContext *ctx, JSValueConst this_val, int argc,
                                        JSValueConst *argv, int magic, JSValue *func_data) {
    (void)this_val;
    (void)func_data;
    swelte_agent_eval_state *e = JS_GetContextOpaque(ctx);
    if (!e || !e->live)
        return JS_ThrowInternalError(ctx, "agent: evaluation is not live");
    int index = magic;
    if (index < 0 || index >= e->bindings.count)
        return JS_ThrowReferenceError(ctx, "agent: unknown binding");
    if (e->hostless)
        return JS_ThrowInternalError(ctx, "agent: binding '%s' has no host dispatcher",
                                     e->bindings.items[index].alias);
    if (e->max_calls > 0 && e->calls >= e->max_calls)
        return JS_ThrowRangeError(ctx, "agent: binding call budget exhausted");
    if (swelte_agent_expired(e))
        return JS_ThrowInternalError(ctx, "agent: evaluation timed out");
    char *owned = NULL;
    size_t alen = 0;
    if (argc > 0 && !JS_IsUndefined(argv[0])) {
        JSValue ser = JS_JSONStringify(ctx, argv[0], JS_UNDEFINED, JS_UNDEFINED);
        if (JS_IsException(ser)) {
            JSValue exc = JS_GetException(ctx);
            JS_FreeValue(ctx, exc);
            JS_FreeValue(ctx, ser);
            return JS_ThrowTypeError(ctx, "agent: binding args must be JSON-serializable");
        }
        size_t slen = 0;
        const char *stext = JS_ToCStringLen(ctx, &slen, ser);
        JS_FreeValue(ctx, ser);
        if (!stext)
            return JS_ThrowTypeError(ctx, "agent: binding args must be JSON-serializable");
        alen = slen;
        if (e->max_result_b > 0 && alen > (size_t)e->max_result_b) {
            JS_FreeCString(ctx, stext);
            return JS_ThrowRangeError(ctx, "agent: binding args exceed result budget");
        }
        if (alen > SWELTE_AGENT_MAX_REQ_B) {
            JS_FreeCString(ctx, stext);
            return JS_ThrowRangeError(ctx, "agent: binding args exceed request budget");
        }
        owned = (char *)malloc(alen + 1);
        if (!owned) {
            JS_FreeCString(ctx, stext);
            return JS_ThrowInternalError(ctx, "agent: out of memory");
        }
        memcpy(owned, stext, alen);
        owned[alen] = 0;
        JS_FreeCString(ctx, stext);
    } else {
        owned = (char *)malloc(3);
        if (!owned)
            return JS_ThrowInternalError(ctx, "agent: out of memory");
        memcpy(owned, "{}", 3);
        alen = 2;
    }
    if (e->next_call >= SWELTE_AGENT_MAX_PENDING) {
        free(owned);
        return JS_ThrowRangeError(ctx, "agent: too many outstanding calls");
    }
    JSValue funcs[2];
    JSValue promise = JS_NewPromiseCapability(ctx, funcs);
    if (JS_IsException(promise)) {
        free(owned);
        return promise;
    }
    int id = ++e->next_call;
    swelte_agent_pending *p = &e->pending[id - 1];
    p->id = id;
    p->binding = index;
    p->settled = 0;
    p->handed_out = 0;
    p->args_json = owned;
    p->resolve = funcs[0];
    p->reject = funcs[1];
    e->calls++;
    return promise;
}

static int swelte_agent_register_hosted(JSContext *ctx, swelte_agent_bindings *b) {
    JSValue global = JS_GetGlobalObject(ctx);
    int rc = 0;
    for (int i = 0; i < b->count; i++) {
        JSValue fn = JS_NewCFunctionData(ctx, swelte_agent_call_hosted, 1, i, 0, NULL);
        if (JS_IsException(fn)) {
            rc = -1;
            break;
        }
        if (JS_SetPropertyStr(ctx, global, b->items[i].alias, fn) < 0) {
            JS_FreeValue(ctx, fn);
            rc = -1;
            break;
        }
    }
    JS_FreeValue(ctx, global);
    return rc;
}




// One binding call (one-shot path): JS `name(args)` → rejected promise.
// The one-shot entry has no host dispatcher by contract, so every call
// fails closed here. The hosted path (`swelte_agent_call_hosted`) queues
// instead. The binding index travels as the C-function `magic`; the
// per-eval registry lives in the context opaque pointer.

// Each context owns a borrowed registry for the duration of its evaluation.
typedef struct {
    swelte_agent_bindings *bindings;
    swelte_agent_host *host;
} swelte_agent_registry;


static JSValue swelte_agent_call(JSContext *ctx, JSValueConst this_val, int argc,
                                 JSValueConst *argv, int magic, JSValue *func_data) {
    (void)this_val;
    (void)argc;
    int index = magic;
    swelte_agent_registry *registry = JS_GetContextOpaque(ctx);
    if (!registry)
        return JS_ThrowInternalError(ctx, "agent: host unavailable");
    swelte_agent_registry reg = *registry;
    if (!reg.bindings || !reg.host)
        return JS_ThrowInternalError(ctx, "agent: host unavailable");
    if (index < 0 || index >= reg.bindings->count)
        return JS_ThrowReferenceError(ctx, "agent: unknown binding");
    if (reg.host->max_calls > 0 && reg.host->calls >= reg.host->max_calls)
        return JS_ThrowRangeError(ctx, "agent: binding call budget exhausted");
    reg.host->calls++;
    const char *args_json = "{}";
    char *owned = NULL;
    if (argc > 0 && !JS_IsUndefined(argv[0])) {
        JSValue ser = JS_JSONStringify(ctx, argv[0], JS_UNDEFINED, JS_UNDEFINED);
        if (!JS_IsException(ser)) {
            size_t alen = 0;
            const char *astr = JS_ToCStringLen(ctx, &alen, ser);
            if (astr) {
                owned = (char *)malloc(alen + 1);
                if (owned) {
                    memcpy(owned, astr, alen);
                    owned[alen] = 0;
                    args_json = owned;
                }
                JS_FreeCString(ctx, astr);
            }
        }
        JS_FreeValue(ctx, ser);
        if (JS_HasException(ctx)) {
            free(owned);
            return JS_ThrowTypeError(ctx, "agent: binding args must be JSON-serializable");
        }
    }
    size_t msg_cap = strlen(reg.bindings->items[index].alias) + strlen(args_json) + 96;
    char *msg = (char *)malloc(msg_cap);
    if (msg) {
        snprintf(msg, msg_cap,
                 "agent: binding '%s' has no host dispatcher in one-shot eval — args %.200s",
                 reg.bindings->items[index].alias, args_json);
    }
    free(owned);
    (void)func_data;
    JSValue err = msg ? JS_ThrowInternalError(ctx, "%s", msg)
                      : JS_ThrowInternalError(ctx, "agent: host dispatcher unavailable");
    free(msg);
    return err;
}

// Register one JS function per binding name on the global object. The
// binding index travels as the C-function `magic`; the per-eval registry
// (bindings + host counters) is claimed in the static slot before the
// context is created and released after it is freed.
//
// QuickJS ownership: `JS_SetPropertyStr` CONSUMES the value (do not free
// after a successful set); `JS_FreeValue(ctx, global)` still required.
static int swelte_agent_register_bindings(JSContext *ctx, swelte_agent_bindings *b) {
    JSValue global = JS_GetGlobalObject(ctx);
    int rc = 0;
    for (int i = 0; i < b->count; i++) {
        JSValue fn = JS_NewCFunctionData(ctx, swelte_agent_call, 1, i, 0, NULL);
        if (JS_IsException(fn)) {
            rc = -1;
            break;
        }
        if (JS_SetPropertyStr(ctx, global, b->items[i].alias, fn) < 0) {
            JS_FreeValue(ctx, fn);
            rc = -1;
            break;
        }
    }
    JS_FreeValue(ctx, global);
    return rc;
}

// Eval entry: wrap the program as an async IIFE (top-level await allowed),
// eval, pump the job queue until it settles, serialize the completion value
// to JSON. Mirrors the render glue's ownership + interrupt + memory rules.
int swelte_agent_eval(int rt_handle, const char *src, int src_len,
                      const char *bindings_json, int bindings_len,
                      char *out_buf, int out_cap, int *result_len_out,
                      int timeout_ms, unsigned mem_cap_mb, int max_calls,
                      int max_result_b, char *diagnostic_buf,
                      int diagnostic_cap) {
    if (result_len_out)
        *result_len_out = 0;
    if (diagnostic_buf && diagnostic_cap > 0)
        diagnostic_buf[0] = 0;
    if (out_cap > 0 && out_buf)
        out_buf[0] = 0;
    JSRuntime *rt = swelte_qjs_rt_at(rt_handle);
    if (!rt)
        return -3;
    if (!src || src_len <= 0 || src_len > 1024 * 1024)
        return -3;
    if (!out_buf || out_cap <= 1)
        return -3;
    if (mem_cap_mb > 0)
        JS_SetMemoryLimit(rt, (size_t)mem_cap_mb * 1024u * 1024u);
    swelte_qjs_budget budget;
    budget.start_ms = swelte_qjs_now_ms();
    budget.timeout_ms = timeout_ms;
    budget.interrupted = 0;
    if (timeout_ms > 0)
        JS_SetInterruptHandler(rt, swelte_qjs_interrupt, &budget);
    swelte_agent_bindings bindings;
    int brc = swelte_agent_parse_bindings(bindings_json, bindings_len, &bindings);
    if (brc != 0) {
        if (timeout_ms > 0)
            JS_SetInterruptHandler(rt, NULL, NULL);
        return brc;
    }
    JSContext *ctx = JS_NewContext(rt);
    if (!ctx) {
        if (timeout_ms > 0)
            JS_SetInterruptHandler(rt, NULL, NULL);
        return -6;
    }
    swelte_agent_host host;
    host.calls = 0;
    host.max_calls = max_calls;
    // The stack registry remains valid until this context is freed.
    swelte_agent_registry claimed = { &bindings, &host };
    JS_SetContextOpaque(ctx, &claimed);
    int rc = -3;
    int reg = swelte_agent_register_bindings(ctx, &bindings);
    if (reg != 0) {
        rc = reg;
        goto done;
    }
    static const char pre[] = "(async () => {";
    static const char post[] = "\n})()";
    int wrapped_len = (int)sizeof(pre) - 1 + src_len + (int)sizeof(post) - 1;
    char *wrapped = (char *)malloc((size_t)wrapped_len + 1);
    if (!wrapped) {
        rc = -6;
        goto done;
    }
    memcpy(wrapped, pre, sizeof(pre) - 1);
    memcpy(wrapped + sizeof(pre) - 1, src, (size_t)src_len);
    memcpy(wrapped + sizeof(pre) - 1 + src_len, post, sizeof(post) - 1);
    wrapped[wrapped_len] = 0;
    JSValue promise = JS_Eval(ctx, wrapped, (size_t)wrapped_len, "<swelte-agent>",
                              JS_EVAL_TYPE_GLOBAL);
    free(wrapped);
    if (JS_IsException(promise)) {
        // Compile error: the return is the JS_EXCEPTION sentinel, not the
        // error object — fetch it via JS_GetException (same as the render
        // glue's `done:` path).
        JSValue exc = JS_GetException(ctx);
        swelte_agent_copy_diagnostic(ctx, exc, diagnostic_buf, diagnostic_cap);
        rc = swelte_agent_fail_code(ctx, exc, &budget);
        JS_FreeValue(ctx, exc);
        JS_FreeValue(ctx, promise);
        goto done;
    }
    for (;;) {
        JSContext *pctx = NULL;
        int pending = JS_ExecutePendingJob(JS_GetRuntime(ctx), &pctx);
        if (pending < 0) {
            JSValue exc = JS_GetException(ctx);
            swelte_agent_copy_diagnostic(ctx, exc, diagnostic_buf, diagnostic_cap);
            rc = swelte_agent_fail_code(ctx, exc, &budget);
            JS_FreeValue(ctx, exc);
            JS_FreeValue(ctx, promise);
            goto done;
        }
        if (pending == 0)
            break;
        if (budget.timeout_ms > 0 &&
            swelte_qjs_now_ms() - budget.start_ms >= (uint64_t)budget.timeout_ms) {
            budget.interrupted = 1;
            JS_FreeValue(ctx, promise);
            rc = -5;
            goto done;
        }
    }
    if (JS_IsException(promise)) {
        JSValue exc = JS_GetException(ctx);
        swelte_agent_copy_diagnostic(ctx, exc, diagnostic_buf, diagnostic_cap);
        rc = swelte_agent_fail_code(ctx, exc, &budget);
        JS_FreeValue(ctx, exc);
        JS_FreeValue(ctx, promise);
        goto done;
    }
    {
        JSValue result = promise;
        if (JS_IsObject(result)) {
            JSPromiseStateEnum state = JS_PromiseState(ctx, result);
            if (state == JS_PROMISE_PENDING) {
                JS_FreeValue(ctx, result);
                rc = -5;
                goto done;
            }
            if (state == JS_PROMISE_REJECTED) {
                JSValue reason = JS_PromiseResult(ctx, result);
                swelte_agent_copy_diagnostic(ctx, reason, diagnostic_buf, diagnostic_cap);
                rc = swelte_agent_fail_code(ctx, reason, &budget);
                JS_FreeValue(ctx, reason);
                JS_FreeValue(ctx, result);
                goto done;
            }
            JSValue value = JS_PromiseResult(ctx, result);
            JS_FreeValue(ctx, result);
            result = value;
        }
        // Bare expression statements under the async-function wrap complete
        // as `undefined` — serialize that as JSON null, never the string
        // "undefined" (a completion value must always be valid JSON).
        if (JS_IsUndefined(result)) {
            JS_FreeValue(ctx, result);
            result = JS_NULL;
        }
        JSValue ser = JS_JSONStringify(ctx, result, JS_UNDEFINED, JS_UNDEFINED);
        JS_FreeValue(ctx, result);
        if (JS_IsException(ser)) {
            JS_FreeValue(ctx, ser);
            rc = -1;
            goto done;
        }
        size_t slen = 0;
        const char *stext = JS_ToCStringLen(ctx, &slen, ser);
        JS_FreeValue(ctx, ser);
        if (!stext) {
            rc = -1;
            goto done;
        }
        if (max_result_b > 0 && (int)slen > max_result_b) {
            JS_FreeCString(ctx, stext);
            rc = -7;
            goto done;
        }
        if (result_len_out)
            *result_len_out = (int)slen;
        {
            size_t copy = slen < (size_t)(out_cap - 1) ? slen : (size_t)(out_cap - 1);
            memcpy(out_buf, stext, copy);
            out_buf[copy] = 0;
        }
        JS_FreeCString(ctx, stext);
        if ((int)slen > out_cap - 1)
            rc = -7;
        else
            rc = 0;
    }
done:
    JS_SetContextOpaque(ctx, NULL);
    JS_FreeContext(ctx);
    if (timeout_ms > 0)
        JS_SetInterruptHandler(rt, NULL, NULL);
    if (rc < 0 && budget.interrupted)
        rc = -5;
    return rc;
}

// ---- Host-driven lifecycle entries ----
static int swelte_agent_claim_slot(void) {
    pthread_mutex_lock(&swelte_agent_mu);
    for (int i = 0; i < SWELTE_AGENT_MAX_EVALS; i++) {
        if (!swelte_agent_evals[i].live) { swelte_agent_evals[i].live = 1; pthread_mutex_unlock(&swelte_agent_mu); return i; }
    }
    pthread_mutex_unlock(&swelte_agent_mu);
    return -1;
}
static int swelte_agent_pump_once(swelte_agent_eval_state *e, char *diag, int cap) {
    JSContext *pctx = NULL;
    int pending = JS_ExecutePendingJob(JS_GetRuntime(e->ctx), &pctx);
    if (pending < 0) {
        JSValue exc = JS_GetException(e->ctx);
        swelte_agent_copy_diagnostic(e->ctx, exc, diag, cap);
        int rc = swelte_agent_fail_code(e->ctx, exc, &e->budget);
        JS_FreeValue(e->ctx, exc);
        e->failed = rc != 0 ? rc : -1;
        return e->failed;
    }
    return pending;
}
static void swelte_agent_finish_if_settled(swelte_agent_eval_state *e) {
    if (e->done || e->failed) return;
    JSPromiseStateEnum st = JS_PromiseState(e->ctx, e->root);
    if (st == JS_PROMISE_PENDING) return;
    JSValue val = JS_PromiseResult(e->ctx, e->root);
    if (st == JS_PROMISE_REJECTED) {
        free(e->final_json); e->final_json = NULL;
        e->failed = swelte_agent_fail_code(e->ctx, val, &e->budget);
        JS_FreeValue(e->ctx, val); return;
    }
    if (JS_IsUndefined(val)) { JS_FreeValue(e->ctx, val); val = JS_NULL; }
    JSValue ser = JS_JSONStringify(e->ctx, val, JS_UNDEFINED, JS_UNDEFINED);
    JS_FreeValue(e->ctx, val);
    if (JS_IsException(ser)) { JS_FreeValue(e->ctx, ser); e->failed = -1; return; }
    size_t slen = 0; const char *stext = JS_ToCStringLen(e->ctx, &slen, ser);
    JS_FreeValue(e->ctx, ser);
    if (!stext) { e->failed = -1; return; }
    if ((e->max_result_b > 0 && (int)slen > e->max_result_b) || slen > SWELTE_AGENT_MAX_REQ_B) { JS_FreeCString(e->ctx, stext); e->failed = -7; return; }
    free(e->final_json);
    e->final_json = (char *)malloc(slen + 1);
    if (!e->final_json) { JS_FreeCString(e->ctx, stext); e->failed = -6; return; }
    memcpy(e->final_json, stext, slen); e->final_json[slen] = 0; e->final_len = (int)slen;
    JS_FreeCString(e->ctx, stext);
    e->done = 1;
}
int swelte_agent_start(int rt_handle, const char *src, int src_len,
                       const char *bindings_json, int bindings_len,
                       int timeout_ms, unsigned mem_cap_mb, int max_calls,
                       int max_result_b, char *diagnostic_buf,
                       int diagnostic_cap) {
    swelte_agent_clear(diagnostic_buf, diagnostic_cap);
    JSRuntime *rt = swelte_qjs_rt_at(rt_handle);
    if (!rt) return -3;
    if (!src || src_len <= 0 || src_len > 1024 * 1024) return -3;
    if (bindings_len < 0 || (bindings_len > 0 && !bindings_json)) return -3;
    if (bindings_len > SWELTE_AGENT_MAX_REQ_B) return -7;
    int slot = swelte_agent_claim_slot();
    if (slot < 0) return -6;
    swelte_agent_eval_state *e = &swelte_agent_evals[slot];
    memset(&e->pending, 0, sizeof(e->pending));
    e->rt_handle = rt_handle; e->ctx = NULL; e->has_root = 0; e->hostless = 0;
    e->calls = 0; e->max_calls = max_calls; e->max_result_b = max_result_b;
    e->next_call = 0; e->done = 0; e->failed = 0; e->final_json = NULL; e->final_len = 0;
    e->budget.start_ms = swelte_qjs_now_ms(); e->budget.timeout_ms = timeout_ms; e->budget.interrupted = 0;
    e->owner = pthread_self(); e->has_owner = 1;
    if (mem_cap_mb > 0) JS_SetMemoryLimit(rt, (size_t)mem_cap_mb * 1024u * 1024u);
    if (timeout_ms > 0) JS_SetInterruptHandler(rt, swelte_qjs_interrupt, &e->budget);
    int brc = swelte_agent_parse_bindings(bindings_json, bindings_len, &e->bindings);
    if (brc != 0) { if (timeout_ms > 0) JS_SetInterruptHandler(rt, NULL, NULL); pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu); return brc; }
    JSContext *ctx = JS_NewContext(rt);
    if (!ctx) { if (timeout_ms > 0) JS_SetInterruptHandler(rt, NULL, NULL); pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu); return -6; }
    e->ctx = ctx; JS_SetContextOpaque(ctx, e);
    if (swelte_agent_register_hosted(ctx, &e->bindings) != 0) { JS_SetContextOpaque(ctx, NULL); JS_FreeContext(ctx); if (timeout_ms > 0) JS_SetInterruptHandler(rt, NULL, NULL); pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu); return -3; }
    static const char pre[] = "(async () => {";
    static const char post[] = "\n})()";
    int wrapped_len = (int)sizeof(pre) - 1 + src_len + (int)sizeof(post) - 1;
    char *wrapped = (char *)malloc((size_t)wrapped_len + 1);
    if (!wrapped) { JS_SetContextOpaque(ctx, NULL); JS_FreeContext(ctx); if (timeout_ms > 0) JS_SetInterruptHandler(rt, NULL, NULL); pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu); return -6; }
    memcpy(wrapped, pre, sizeof(pre) - 1); memcpy(wrapped + sizeof(pre) - 1, src, (size_t)src_len);
    memcpy(wrapped + sizeof(pre) - 1 + src_len, post, sizeof(post) - 1); wrapped[wrapped_len] = 0;
    JSValue root = JS_Eval(ctx, wrapped, (size_t)wrapped_len, "<swelte-agent>", JS_EVAL_TYPE_GLOBAL);
    free(wrapped);
    if (JS_IsException(root)) {
        JSValue exc = JS_GetException(ctx); swelte_agent_copy_diagnostic(ctx, exc, diagnostic_buf, diagnostic_cap);
        int rc = swelte_agent_fail_code(ctx, exc, &e->budget);
        JS_FreeValue(ctx, exc); JS_FreeValue(ctx, root);
        JS_SetContextOpaque(ctx, NULL); JS_FreeContext(ctx);
        if (timeout_ms > 0) JS_SetInterruptHandler(rt, NULL, NULL);
        pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu);
        return rc;
    }
    e->root = root; e->has_root = 1;
    pthread_mutex_lock(&swelte_agent_mu);
    if (++swelte_agent_gen == 0) swelte_agent_gen = 1;
    e->generation = swelte_agent_gen;
    int handle = swelte_agent_handle_for(slot, e->generation);
    pthread_mutex_unlock(&swelte_agent_mu);
    return handle;
}
static swelte_agent_pending *swelte_agent_oldest_open(swelte_agent_eval_state *e) {
    // Oldest open call not yet handed to the host (see handed_out above):
    // already-handed-out calls stay open until settled, but poll must not
    // re-return them or later concurrent requests would never surface.
    for (int i = 0; i < e->next_call && i < SWELTE_AGENT_MAX_PENDING; i++) {
        if (!e->pending[i].settled && !e->pending[i].handed_out && e->pending[i].args_json) return &e->pending[i];
    }
    return NULL;
}
int swelte_agent_poll(int eval_handle, char *req_buf, int req_cap,
                      int *req_len_out, char *diagnostic_buf,
                      int diagnostic_cap) {
    if (req_len_out) *req_len_out = 0;
    swelte_agent_clear(diagnostic_buf, diagnostic_cap);
    if (req_cap > 0 && req_buf) req_buf[0] = 0;
    swelte_agent_eval_state *e = swelte_agent_lookup(eval_handle);
    if (!e) return -8;
    if (!e->ctx) return -8;
    if (swelte_agent_check_owner(e, diagnostic_buf, diagnostic_cap) != 0) return -8;
    if (!req_buf || req_cap <= 1) return -3;
    if (swelte_agent_expired(e)) return -5;
    for (;;) {
        int pumped = swelte_agent_pump_once(e, diagnostic_buf, diagnostic_cap);
        if (pumped < 0) return e->failed;
        swelte_agent_finish_if_settled(e);
        if (e->failed) return e->failed;
        swelte_agent_pending *open = swelte_agent_oldest_open(e);
        if (open) {
            // A request queued past the wall deadline fails closed here:
            // the host dispatch window has expired (I/O gap included).
            if (swelte_agent_expired(e)) return -5;
            const char *nm = e->bindings.items[open->binding].tool;
            size_t nm_cap = strlen(nm) * 6 + 1;
            char *escnm = (char *)malloc(nm_cap);
            if (!escnm) { free(escnm); return -6; }
            swelte_agent_escape_json(nm, escnm, nm_cap);
            int need = snprintf(NULL, 0, "{\"eval\":%d,\"call\":%d,\"binding\":\"%s\",\"args\":%s}", eval_handle, open->id, escnm, open->args_json);
            if (need < 0) { free(escnm); return -1; }
            if (need > SWELTE_AGENT_MAX_REQ_B) { free(escnm); return -7; }
            if (req_len_out) *req_len_out = need;
            if (need > req_cap - 1) { free(escnm); return -7; }
            snprintf(req_buf, (size_t)req_cap, "{\"eval\":%d,\"call\":%d,\"binding\":\"%s\",\"args\":%s}", eval_handle, open->id, escnm, open->args_json);
            free(escnm);
            open->handed_out = 1;
            return 0;
        }
        if (e->done) {
            if (req_len_out) *req_len_out = e->final_len;
            size_t copy = (size_t)e->final_len < (size_t)(req_cap - 1) ? (size_t)e->final_len : (size_t)(req_cap - 1);
            if (e->final_json) memcpy(req_buf, e->final_json, copy);
            req_buf[copy] = 0;
            if (e->final_len > req_cap - 1) return -7;
            return 2;
        }
        if (pumped == 0) { if (swelte_agent_expired(e)) return -5; return 1; }
    }
}
int swelte_agent_settle(int eval_handle, int call_id, int ok,
                        const char *result_json, int result_len,
                        char *diagnostic_buf, int diagnostic_cap) {
    swelte_agent_clear(diagnostic_buf, diagnostic_cap);
    swelte_agent_eval_state *e = swelte_agent_lookup(eval_handle);
    if (!e) return -8;
    if (!e->ctx) return -8;
    if (swelte_agent_check_owner(e, diagnostic_buf, diagnostic_cap) != 0) return -8;
    if (swelte_agent_expired(e)) return -5;
    if (call_id <= 0 || call_id > e->next_call || call_id > SWELTE_AGENT_MAX_PENDING) return -2;
    swelte_agent_pending *p = &e->pending[call_id - 1];
    if (p->settled || !p->args_json) return -2;
    if (ok) {
        if (!result_json || result_len < 0) return -3;
        if (result_len > SWELTE_AGENT_MAX_REQ_B || (e->max_result_b > 0 && result_len > e->max_result_b)) return -7;
        JSValue val = JS_ParseJSON(e->ctx, result_json, (size_t)result_len, "<swelte-result>");
        if (JS_IsException(val)) {
            JSValue exc = JS_GetException(e->ctx); swelte_agent_copy_diagnostic(e->ctx, exc, diagnostic_buf, diagnostic_cap);
            JS_FreeValue(e->ctx, exc); JS_FreeValue(e->ctx, val); return -3;
        }
        JSValue r = JS_Call(e->ctx, p->resolve, JS_UNDEFINED, 1, (JSValueConst *)&val);
        JS_FreeValue(e->ctx, val);
        if (JS_IsException(r)) {
            JSValue exc = JS_GetException(e->ctx); swelte_agent_copy_diagnostic(e->ctx, exc, diagnostic_buf, diagnostic_cap);
            JS_FreeValue(e->ctx, exc); JS_FreeValue(e->ctx, r); swelte_agent_free_call(e->ctx, p); return -1;
        }
        JS_FreeValue(e->ctx, r); swelte_agent_free_call(e->ctx, p); return 0;
    }
    JSValue msg;
    if (result_json && result_len > 0) {
        if (result_len > SWELTE_AGENT_MAX_REQ_B) return -7;
        char *tmp = (char *)malloc((size_t)result_len + 1);
        if (!tmp) return -6;
        memcpy(tmp, result_json, (size_t)result_len); tmp[result_len] = 0;
        msg = JS_NewString(e->ctx, tmp); free(tmp);
        if (JS_IsException(msg)) return -1;
    } else { msg = JS_NewString(e->ctx, "agent: host rejected the call"); if (JS_IsException(msg)) return -1; }
    JSValue r = JS_Call(e->ctx, p->reject, JS_UNDEFINED, 1, (JSValueConst *)&msg);
    JS_FreeValue(e->ctx, msg);
    if (JS_IsException(r)) {
        JSValue exc = JS_GetException(e->ctx); JS_FreeValue(e->ctx, exc); JS_FreeValue(e->ctx, r);
        swelte_agent_free_call(e->ctx, p); return -1;
    }
    JS_FreeValue(e->ctx, r); swelte_agent_free_call(e->ctx, p); return 0;
}
void swelte_agent_dispose(int eval_handle) {
    swelte_agent_eval_state *e = swelte_agent_lookup(eval_handle);
    if (!e) return;
    if (!e->ctx) { pthread_mutex_lock(&swelte_agent_mu); e->live = 0; pthread_mutex_unlock(&swelte_agent_mu); return; }
    if (!e->has_owner || !pthread_equal(e->owner, pthread_self())) return;
    if (e->has_root) { JS_FreeValue(e->ctx, e->root); e->has_root = 0; }
    for (int i = 0; i < e->next_call && i < SWELTE_AGENT_MAX_PENDING; i++) {
        if (!e->pending[i].settled && e->pending[i].args_json) swelte_agent_free_call(e->ctx, &e->pending[i]);
    }
    free(e->final_json); e->final_json = NULL; e->final_len = 0;
    JS_SetContextOpaque(e->ctx, NULL); JS_FreeContext(e->ctx); e->ctx = NULL;
    if (e->budget.timeout_ms > 0) JS_SetInterruptHandler(swelte_qjs_rt_at(e->rt_handle), NULL, NULL);
    pthread_mutex_lock(&swelte_agent_mu);
    e->live = 0; if (++swelte_agent_gen == 0) swelte_agent_gen = 1;
    pthread_mutex_unlock(&swelte_agent_mu);
}
