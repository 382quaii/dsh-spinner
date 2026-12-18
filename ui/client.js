/**
 * dsh-spinner — Web Client settings page (P4) + read-only orchestration canvas tab (P5a).
 *
 * A single settings.section contribution in the DSH Settings page, inspired by the
 * preferences-card layout of dsh-context: tabs + grouped cards + small controls.
 * It only talks to the Host's same-origin /api/spinner/* JSON routes; it never
 * reads another plugin's DOM, never renders chat content, never calls a model.
 * All visible strings are plain Chinese; theme colors come from --dsw-alias-* tokens.
 */
(function bootstrapSpinnerClient() {
  'use strict';
  var loader = typeof window === 'object' ? window.__ModuleLoader__ : undefined;
  if (!loader || typeof loader.load !== 'function') return;

  loader.load({
    id: 'dsh-spinner',
    factory: function (require) {
      var React = null;
      try { React = require('react'); } catch (error) { React = null; }
      if (!React || typeof React.createElement !== 'function') return { inject: [], apply: function () {} };
      var h = React.createElement;
      var useState = React.useState, useEffect = React.useEffect, useCallback = React.useCallback, useRef = React.useRef;

      var API = {
        overview: '/api/spinner/overview',
        preferences: '/api/spinner/preferences',
        preview: '/api/spinner/preview',
        canvas: '/api/spinner/canvas',
        canvasLayout: '/api/spinner/canvas-layout'
      };
      var TABS = [
        ['overview', '概览'],
        ['workbench', '工作台'],
        ['preferences', '偏好设置'],
        ['dialects', '方言'],
        ['templates', '模板'],
        ['org', '组织模式']
      ];
      var TAB_LABEL = {};
      TABS.forEach(function (t) { TAB_LABEL[t[0]] = t[1]; });
      var PROJECTIONS = [['form', '表单'], ['dag', '文本 DAG'], ['mermaid', 'Mermaid']];

      var CSS = [
        '.sp-root{display:flex;flex-direction:column;gap:14px;padding:4px 0 28px;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5;min-width:0;}',
        '.sp-root *{box-sizing:border-box;}',
        '.sp-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
        '.sp-title{margin:0;font-size:20px;font-weight:650;letter-spacing:.1px;line-height:1.3;}',
        '.sp-sub{font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-small{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
        '.sp-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}',
        '.sp-row.between{justify-content:space-between;}',
        '.sp-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);padding-bottom:8px;}',
        '.sp-tab{appearance:none;border:1px solid transparent;border-radius:8px;padding:6px 12px;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:13px;cursor:pointer;}',
        '.sp-tab:hover{color:var(--dsw-alias-label-primary,#1f2328);}',
        '.sp-tab.active{background:var(--dsw-alias-bg-layer-2,#f3f4f6);border-color:var(--dsw-alias-border-l1,#e5e7eb);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;}',
        '.sp-card{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#ffffff);padding:14px 16px;min-width:0;}',
        '.sp-card-title{font-size:14px;font-weight:600;margin:0 0 8px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;color:var(--dsw-alias-label-primary,#1f2328);}',
        '.sp-card + .sp-card{margin-top:0;}',
        '.sp-grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));}',
        '.sp-stats{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));}',
        '.sp-stat{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-layer-2,#f9fafb);min-width:0;}',
        '.sp-stat .k{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-stat .v{font-size:20px;font-weight:650;margin-top:2px;line-height:1.25;}',
        '.sp-stat .h{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);margin-top:2px;}',
        '.sp-pill{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 8px;font-size:11px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-2,#f9fafb);color:var(--dsw-alias-label-secondary,#6b7280);white-space:nowrap;line-height:1.5;}',
        '.sp-pill.ok{color:#0f766e;border-color:rgba(15,118,110,.3);background:rgba(15,118,110,.08);}',
        '.sp-pill.err{color:var(--dsw-alias-state-error-primary,#b91c1c);border-color:rgba(185,28,28,.3);background:rgba(185,28,28,.08);}',
        '.sp-pill.accent{color:var(--dsw-alias-brand-primary,#2563eb);border-color:rgba(37,99,235,.3);background:rgba(37,99,235,.08);}',
        '.sp-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2,#d1d5db);border-radius:8px;padding:5px 12px;background:var(--dsw-alias-bg-layer-2,#f9fafb);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;cursor:pointer;line-height:1.6;}',
        '.sp-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#2563eb);}',
        '.sp-btn:disabled{opacity:.5;cursor:not-allowed;}',
        '.sp-btn.primary{background:var(--dsw-alias-brand-primary,#2563eb);border-color:var(--dsw-alias-brand-primary,#2563eb);color:#ffffff;}',
        '.sp-btn.danger{color:var(--dsw-alias-state-error-primary,#b91c1c);}',
        '.sp-select,.sp-input{width:100%;min-width:0;padding:6px 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#d1d5db);background:var(--dsw-alias-bg-base,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;}',
        '.sp-field{display:flex;flex-direction:column;gap:4px;min-width:0;}',
        '.sp-label{font-size:12px;font-weight:600;}',
        '.sp-hint{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-msg{border-radius:8px;padding:8px 10px;font-size:12px;border:1px solid transparent;}',
        '.sp-msg.ok{background:rgba(15,118,110,.08);color:#0f766e;border-color:rgba(15,118,110,.25);}',
        '.sp-msg.err{background:rgba(185,28,28,.08);color:var(--dsw-alias-state-error-primary,#b91c1c);border-color:rgba(185,28,28,.25);}',
        '.sp-msg.info{background:var(--dsw-alias-bg-layer-2,#f9fafb);color:var(--dsw-alias-label-secondary,#6b7280);border-color:var(--dsw-alias-border-l1,#e5e7eb);}',
        '.sp-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-2,#f9fafb);border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:10px 12px;margin:0;max-height:460px;overflow:auto;color:var(--dsw-alias-label-primary,#1f2328);}',
        '.sp-list{margin:0;padding-left:18px;}',
        '.sp-list li{margin:2px 0;}',
        '.sp-node{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:10px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2,#f9fafb);min-width:0;}',
        '.sp-node-title{font-weight:600;font-size:12px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;}',
        '.sp-kv{display:grid;grid-template-columns:max-content 1fr;gap:3px 10px;font-size:12px;margin:0;}',
        '.sp-kv dt{color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-kv dd{margin:0;word-break:break-all;}',
        '.sp-switch{display:inline-flex;align-items:center;gap:8px;cursor:pointer;user-select:none;font-size:12px;}',
        '.sp-switch input{appearance:none;-webkit-appearance:none;width:34px;height:20px;border-radius:999px;background:var(--dsw-alias-border-l2,#d1d5db);position:relative;cursor:pointer;transition:background .15s;flex:none;margin:0;border:0;}',
        '.sp-switch input:checked{background:var(--dsw-alias-brand-primary,#2563eb);}',
        '.sp-switch input::after{content:\"\";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#ffffff;transition:left .15s;}',
        '.sp-switch input:checked::after{left:16px;}',
        '.sp-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:2px;gap:2px;background:var(--dsw-alias-bg-layer-2,#f9fafb);flex-wrap:wrap;}',
        '.sp-seg button{appearance:none;border:0;border-radius:6px;padding:4px 10px;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;cursor:pointer;}',
        '.sp-seg button.active{background:var(--dsw-alias-bg-base,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08);}',
        '.sp-seg button:disabled{opacity:.5;cursor:not-allowed;}',
        '.sp-details{font-size:12px;}',
        '.sp-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;}',
        '.sp-details[open] summary{margin-bottom:6px;}',
        '.sp-bar{height:5px;border-radius:999px;background:var(--dsw-alias-border-l1,#e5e7eb);overflow:hidden;margin-top:4px;}',
        '.sp-bar>span{display:block;height:100%;background:var(--dsw-alias-brand-primary,#2563eb);border-radius:999px;}',
        '.sp-pre{white-space:pre-wrap;word-break:break-word;}',
        '@media (max-width:640px){.sp-title{font-size:18px;}.sp-grid{grid-template-columns:1fr;}}'
      ].join('\n');

      function api(path, body) {
        var init = body === undefined
          ? { method: 'GET', headers: { accept: 'application/json' } }
          : { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) };
        return fetch(path, init).then(function (res) {
          return res.json().catch(function () { throw new Error('响应不是合法 JSON（HTTP ' + res.status + '）'); }).then(function (data) {
            if (!res.ok || (data && data.ok === false)) {
              var msg = data && Array.isArray(data.errors) && data.errors.length
                ? data.errors.map(function (e) { return e && e.message ? e.message : (e && e.code ? e.code : String(e)); }).join('；')
                : 'HTTP ' + res.status;
              var err = new Error(msg);
              err.code = data && data.errors && data.errors[0] ? data.errors[0].code : 'HTTP_' + res.status;
              err.status = res.status;
              throw err;
            }
            return data;
          });
        }, function (e) {
          throw new Error('无法连接 DSH 服务：' + (e && e.message ? e.message : String(e)));
        });
      }

      function fmtHash(s) {
        if (typeof s !== 'string' || !s) return '—';
        return s.length > 26 ? s.slice(0, 17) + '…' + s.slice(-6) : s;
      }
      function fmtTime(s) {
        if (typeof s !== 'string' || !s) return '—';
        try { return new Date(s).toLocaleString(); } catch (e) { return s; }
      }
      function errText(e) { return e && e.message ? e.message : String(e); }

      function Pill(props) {
        return h('span', { className: 'sp-pill' + (props.tone ? ' ' + props.tone : ''), title: props.title }, props.children);
      }
      function Msg(props) {
        return h('div', { className: 'sp-msg ' + (props.kind || 'info'), role: props.kind === 'err' ? 'alert' : 'status' }, props.children);
      }
      function Card(props) {
        return h('div', { className: 'sp-card' },
          props.title !== undefined ? h('div', { className: 'sp-card-title' }, h('span', null, props.title), props.extra || null) : null,
          props.children
        );
      }
      function Segmented(props) {
        return h('div', { className: 'sp-seg', role: 'group', 'aria-label': props.label || undefined },
          props.options.map(function (opt) {
            var active = opt.value === props.value;
            return h('button', {
              key: opt.value, type: 'button', className: active ? 'active' : '',
              'aria-pressed': active ? 'true' : 'false',
              disabled: props.disabled === true,
              onClick: function () { if (!active && !props.disabled) props.onChange(opt.value); }
            }, opt.label);
          })
        );
      }
      function Toggle(props) {
        return h('label', { className: 'sp-switch' },
          h('input', { type: 'checkbox', checked: props.checked === true, disabled: props.disabled === true, onChange: function (e) { props.onChange(e.target.checked); } }),
          h('span', null, props.label)
        );
      }
      function DiagList(props) {
        var items = props.items || [];
        if (items.length === 0) return null;
        return h('div', { className: 'sp-col', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          items.map(function (d, i) {
            return h('div', { key: (d && d.code ? d.code : 'diag') + ':' + i, className: 'sp-msg ' + (d && d.level === 'warning' ? 'info' : 'err') },
              h('span', { className: 'sp-mono sp-small' }, '[' + (d && d.code ? d.code : 'DIAG') + '] ' + (d && d.path ? d.path + '：' : '') + (d && d.message ? d.message : String(d)))
            );
          })
        );
      }

      // ---------------------------------------------------------------- Overview
      function OverviewTab(props) {
        var data = props.data;
        var p = data.plugin;
        var custom = data.customDialects || { count: 0, errors: [] };
        var meta = data.preferencesMeta || {};
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          meta.error ? h(Msg, { kind: 'err' }, meta.error) : null,
          h(Card, { title: '插件状态', extra: h(Pill, { tone: 'accent' }, 'v' + p.version) },
            h('p', { style: { margin: '0 0 10px' } }, p.description || 'dsh-spinner：编排编译器与能力治理平面。'),
            h('div', { className: 'sp-stats' },
              h('div', { className: 'sp-stat' }, h('div', { className: 'k' }, '内置方言'), h('div', { className: 'v' }, String(data.dialects.length)), h('div', { className: 'h' }, 'deepseek … generic')),
              h('div', { className: 'sp-stat' }, h('div', { className: 'k' }, '启动模板'), h('div', { className: 'v' }, String(data.templates.length)), h('div', { className: 'h' }, 'feature-slice 等')),
              h('div', { className: 'sp-stat' }, h('div', { className: 'k' }, 'org 模式'), h('div', { className: 'v' }, String(data.orgPatterns.length)), h('div', { className: 'h' }, 'flat / phased / pair …')),
              h('div', { className: 'sp-stat' }, h('div', { className: 'k' }, 'DSH 工具'), h('div', { className: 'v' }, String(p.tools.length)), h('div', { className: 'h' }, 'validate · compile · project'))
            ),
            h('div', { className: 'sp-row', style: { marginTop: '12px' } },
              h('button', { type: 'button', className: 'sp-btn primary', onClick: function () { props.goTab('workbench'); } }, '打开工作台'),
              h('button', { type: 'button', className: 'sp-btn', onClick: function () { props.goTab('preferences'); } }, '偏好设置'),
              h('button', { type: 'button', className: 'sp-btn', onClick: function () { props.goTab('dialects'); } }, '方言'),
              h('button', { type: 'button', className: 'sp-btn', onClick: function () { props.goTab('templates'); } }, '模板'),
              h('button', { type: 'button', className: 'sp-btn', onClick: function () { props.goTab('org'); } }, '组织模式')
            )
          ),
          h(Card, { title: '能力地图' },
            h('div', { className: 'sp-grid' },
              data.capabilities.map(function (c) {
                return h('div', { key: c.id, className: 'sp-node' },
                  h('div', { className: 'sp-node-title' }, h(Pill, { tone: 'accent' }, c.id), h('span', null, c.title)),
                  h('div', { className: 'sp-small', style: { marginTop: '4px' } }, c.detail)
                );
              })
            )
          ),
          h(Card, { title: 'DSH 工具' },
            h('ul', { className: 'sp-list', style: { margin: 0 } },
              p.tools.map(function (t) {
                var desc = t === 'spinner_validate' ? 'IR 静态校验；gate=true 走模板门禁' : t === 'spinner_compile' ? '八方言提示词编译（可 gate / strict / now）' : '只读投影：form / dag / mermaid';
                return h('li', { key: t }, h('span', { className: 'sp-mono' }, t), ' — ' + desc);
              })
            )
          ),
          h(Card, { title: '自定义方言' },
            h('div', { className: 'sp-row' },
              h(Pill, { tone: custom.count > 0 ? 'ok' : undefined }, custom.count > 0 ? '已加载 ' + custom.count + ' 个' : '未发现自定义方言'),
              custom.ok === false ? h(Pill, { tone: 'err' }, '有加载错误') : null
            ),
            h('div', { className: 'sp-small sp-mono', style: { marginTop: '6px', wordBreak: 'break-all' } }, custom.dir || ''),
            custom.errors && custom.errors.length > 0 ? h('div', { style: { marginTop: '8px' } }, h(DiagList, { items: custom.errors })) : null
          )
        );
      }

      // ---------------------------------------------------------------- Workbench
      function FormSummary(props) {
        var form = props.form;
        if (!form) return null;
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
          h('div', { className: 'sp-row' },
            (form.inputs || []).map(function (i) { return h(Pill, { key: 'in-' + i.name, tone: 'accent' }, '输入 · ' + (i.label || i.name) + ' (' + i.name + ')'); }),
            (form.outputs || []).map(function (o) { return h(Pill, { key: 'out-' + o.name }, '输出 · ' + (o.label || o.name) + ' (' + o.name + ')'); })
          ),
          h('div', { className: 'sp-grid' },
            (form.nodes || []).map(function (n) {
              return h('div', { key: n.id, className: 'sp-node' },
                h('div', { className: 'sp-node-title' },
                  h('span', null, n.label || n.id),
                  h(Pill, { tone: 'accent' }, n.kind),
                  n.impl ? h(Pill, null, n.impl) : null,
                  n.hasIntent ? h(Pill, { tone: 'ok' }, 'intent') : null
                ),
                h('div', { className: 'sp-small sp-mono', style: { marginTop: '2px' } }, n.id),
                (n.inputs && n.inputs.length > 0) ? h('div', { className: 'sp-small', style: { marginTop: '4px' } }, '入：' + n.inputs.map(function (p) { return p.name + ':' + p.type; }).join(' · ')) : null,
                (n.outputs && n.outputs.length > 0) ? h('div', { className: 'sp-small' }, '出：' + n.outputs.map(function (p) { return p.name + ':' + p.type; }).join(' · ')) : null
              );
            })
          ),
          (form.loops && form.loops.length > 0)
            ? h('div', { className: 'sp-small' }, '循环：' + form.loops.map(function (l) { return l.id || l.controller || JSON.stringify(l); }).join(' · '))
            : h('div', { className: 'sp-small' }, '循环：无')
        );
      }

      function WorkbenchTab(props) {
        var work = props.work;
        var setWork = props.setWork;
        var [preview, setPreview] = useState(null);
        var [loading, setLoading] = useState(true);
        var [error, setError] = useState('');
        var [tick, setTick] = useState(0);
        var [copyState, setCopyState] = useState('');

        useEffect(function () {
          var alive = true;
          setLoading(true);
          setError('');
          setCopyState('');
          api(API.preview, { template: work.template, dialect: work.dialect, strict: work.strict }).then(function (data) {
            if (alive) setPreview(data);
          }, function (e) {
            if (alive) { setPreview(null); setError(errText(e)); }
          }).then(function () { if (alive) setLoading(false); });
          return function () { alive = false; };
        }, [work.template, work.dialect, work.strict, tick]);

        function upd(patch) { setWork(Object.assign({}, work, patch)); }
        function copyPrompt() {
          var comp = preview && preview.compilation;
          if (!comp || !comp.prompt) return;
          try {
            if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
              navigator.clipboard.writeText(comp.prompt).then(function () { setCopyState('已复制'); }, function () { setCopyState('复制失败（剪贴板不可用）'); });
            } else setCopyState('复制失败（剪贴板不可用）');
          } catch (e) { setCopyState('复制失败（剪贴板不可用）'); }
        }

        var controls = h(Card, { title: '预览选择' },
          h('div', { className: 'sp-grid' },
            h('label', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '模板'),
              h('select', { className: 'sp-select', value: work.template, onChange: function (e) { upd({ template: e.target.value }); } },
                props.templates.filter(function (t) { return t.ok !== false; }).map(function (t) { return h('option', { key: t.id, value: t.id }, t.name + '（' + t.id + '）'); })
              )
            ),
            h('label', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '方言'),
              h('select', { className: 'sp-select', value: work.dialect, onChange: function (e) { upd({ dialect: e.target.value }); } },
                props.dialects.map(function (d) { return h('option', { key: d.id, value: d.id }, d.label + '（' + d.id + '）'); })
              )
            ),
            h('div', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '投影形式'),
              h(Segmented, { value: work.projection, options: PROJECTIONS.map(function (p) { return { value: p[0], label: p[1] }; }), onChange: function (v) { upd({ projection: v }); } })
            ),
            h('div', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '编译选项'),
              h('div', { className: 'sp-row', style: { minHeight: '30px' } }, h(Toggle, { checked: work.strict === true, label: 'strict（严格模式）', onChange: function (v) { upd({ strict: v }); } }))
            )
          )
        );

        if (loading) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, controls, h(Card, null, h('div', { className: 'sp-sub' }, '正在生成预览…')));
        if (error) return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } }, controls, h(Msg, { kind: 'err' }, '预览失败：' + error), h('div', null, h('button', { type: 'button', className: 'sp-btn', onClick: function () { setTick(tick + 1); } }, '重试')));
        if (!preview) return h('div', null, controls);

        var summary = (props.templates || []).filter(function (t) { return t.id === preview.template.id; })[0] || null;
        var comp = preview.compilation;
        var validationOk = preview.validation && preview.validation.ok === true;
        var gateOk = preview.gate && preview.gate.ok === true;
        var diags = [];
        (preview.validation && preview.validation.errors ? preview.validation.errors : []).forEach(function (d) { diags.push(d); });
        (preview.validation && preview.validation.warnings ? preview.validation.warnings : []).forEach(function (d) { diags.push(d); });
        (preview.gate && preview.gate.errors ? preview.gate.errors : []).forEach(function (d) { diags.push(d); });
        (preview.gate && preview.gate.warnings ? preview.gate.warnings : []).forEach(function (d) { diags.push(d); });

        var proj = preview.projections || {};
        var projectionBody;
        if (work.projection === 'form') {
          projectionBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
            h(FormSummary, { form: proj.form }),
            h('details', { className: 'sp-details' }, h('summary', null, '查看表单原始 JSON'), h('pre', { className: 'sp-code', style: { marginTop: '6px' } }, JSON.stringify(proj.form, null, 2)))
          );
        } else if (work.projection === 'dag') {
          projectionBody = h('pre', { className: 'sp-code' }, proj.dag || '');
        } else {
          projectionBody = h('pre', { className: 'sp-code' }, proj.mermaid || '');
        }

        var promptBody;
        if (!comp) {
          promptBody = h(Msg, { kind: 'err' }, '校验未通过，未生成提示词。请先查看上方诊断。');
        } else if (!comp.prompt) {
          promptBody = h('div', null, h(Msg, { kind: 'err' }, '编译未产出该方言的提示词。'), h(DiagList, { items: comp.errors || [] }));
        } else {
          var stats = comp.dialectStats || [];
          var maxTok = 1;
          stats.forEach(function (s) { if (s.tokenEstimate > maxTok) maxTok = s.tokenEstimate; });
          promptBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
            h('div', { className: 'sp-row between' },
              h('div', { className: 'sp-row' },
                h(Pill, { tone: 'accent' }, '目标：' + (comp.targetModel || comp.selectedDialect)),
                h(Pill, null, '≈ ' + comp.tokenEstimate + ' tokens'),
                h(Pill, null, '生成于 ' + fmtTime(comp.generatedAt)),
                h('span', { className: 'sp-small sp-mono' }, fmtHash(comp.promptDigest))
              ),
              h('div', { className: 'sp-row' },
                copyState ? h('span', { className: 'sp-small' }, copyState) : null,
                h('button', { type: 'button', className: 'sp-btn primary', onClick: copyPrompt }, '复制提示词')
              )
            ),
            h('pre', { className: 'sp-code sp-prompt' }, comp.prompt),
            h('div', null,
              h('div', { className: 'sp-label', style: { marginBottom: '4px' } }, '八方言 token 估算'),
              h('div', { className: 'sp-grid', style: { gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))' } },
                stats.map(function (s) {
                  return h('div', { key: s.id, className: 'sp-node' },
                    h('div', { className: 'sp-node-title' }, h('span', null, s.label || s.id), s.id === comp.selectedDialect ? h(Pill, { tone: 'accent' }, '当前') : null),
                    h('div', { className: 'sp-small' }, String(s.tokenEstimate) + ' tok · ' + String(s.promptLength) + ' chars'),
                    h('div', { className: 'sp-bar' }, h('span', { style: { width: Math.max(4, Math.round((s.tokenEstimate / maxTok) * 100)) + '%' } }))
                  );
                })
              )
            )
          );
        }

        var detailsCard = props.showDiagnostics ? h(Card, { title: '诊断详情' },
          h('dl', { className: 'sp-kv' },
            h('dt', null, 'contractHash'), h('dd', { className: 'sp-mono' }, preview.contractHash || '—'),
            h('dt', null, 'irDigest'), h('dd', { className: 'sp-mono' }, preview.irDigest || '—'),
            h('dt', null, 'promptDigest'), h('dd', { className: 'sp-mono' }, (comp && comp.promptDigest) || '—'),
            h('dt', null, 'manifest'), h('dd', null, String(preview.template.manifestId || '—') + ' · v' + String(preview.template.version || '—') + ' · ' + String(preview.template.layer || '—')),
            h('dt', null, 'formatVersion'), h('dd', null, String(preview.template.formatVersion || '—')),
            h('dt', null, '预览生成时间'), h('dd', null, fmtTime(preview.generatedAt))
          )
        ) : null;

        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          controls,
          h(Card, {
            title: preview.template.name,
            extra: h('div', { className: 'sp-row' },
              h(Pill, { tone: validationOk ? 'ok' : 'err' }, validationOk ? '校验通过' : '校验失败'),
              h(Pill, { tone: gateOk ? 'ok' : 'err' }, gateOk ? '模板门禁通过' : '模板门禁未通过'),
              comp ? h(Pill, { tone: comp.ok ? 'ok' : 'err' }, comp.ok ? '编译通过' : '编译失败') : null
            )
          },
            h('div', { className: 'sp-sub', style: { marginBottom: '8px' } }, preview.template.description || ''),
            h('div', { className: 'sp-row' },
              h(Pill, { tone: 'accent' }, preview.template.id),
              preview.template.layer ? h(Pill, null, 'layer: ' + preview.template.layer) : null,
              (preview.template.tags || []).map(function (tag) { return h(Pill, { key: tag }, '#' + tag); }),
              summary ? h(Pill, null, summary.nodeCount + ' 节点 · ' + summary.edgeCount + ' 边 · ' + summary.joinCount + ' join') : null,
              h(Pill, { title: preview.contractHash || '' }, h('span', { className: 'sp-mono' }, fmtHash(preview.contractHash)))
            ),
            !props.showDiagnostics ? h('div', { className: 'sp-small', style: { marginTop: '8px' } }, '开启「显示诊断详情」后可查看完整哈希与 IR 摘要。') : null
          ),
          diags.length > 0 ? h(Card, { title: '诊断（' + diags.length + ' 条）' }, h(DiagList, { items: diags })) : null,
          h(Card, { title: '投影 · 只读', extra: h('span', { className: 'sp-small' }, '不会修改 IR') }, projectionBody),
          h(Card, { title: '编译提示词', extra: comp && comp.strict ? h(Pill, null, 'strict') : null }, promptBody),
          detailsCard
        );
      }

      // ---------------------------------------------------------------- Preferences
      function PreferencesTab(props) {
        var prefs = props.prefs;
        var data = props.data;
        var saving = props.saving;
        var save = function (patch, msg) { props.savePrefs(patch, msg); };
        var meta = data.preferencesMeta || {};
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          h(Card, { title: '默认工作台', extra: h('span', { className: 'sp-small' }, '保存后下次刷新概览生效') },
            h('div', { className: 'sp-field' },
              h('span', { className: 'sp-label' }, '打开设置页时默认显示的标签'),
              h(Segmented, { value: prefs.defaultTab, options: TABS.map(function (t) { return { value: t[0], label: t[1] }; }), disabled: saving, onChange: function (v) { save({ defaultTab: v }, '默认标签已保存'); } }),
              h('span', { className: 'sp-hint' }, '本设置页每次重新打开时先显示这里选中的标签。')
            ),
            h('div', { className: 'sp-grid', style: { marginTop: '12px' } },
              h('label', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '默认模板'),
                h('select', { className: 'sp-select', value: prefs.defaultTemplate, disabled: saving, onChange: function (e) { save({ defaultTemplate: e.target.value }, '默认模板已保存'); } },
                  data.templates.filter(function (t) { return t.ok !== false; }).map(function (t) { return h('option', { key: t.id, value: t.id }, t.name + '（' + t.id + '）'); })
                ),
                h('span', { className: 'sp-hint' }, '工作台开始时选中的启动模板。')
              ),
              h('label', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '默认方言'),
                h('select', { className: 'sp-select', value: prefs.defaultDialect, disabled: saving, onChange: function (e) { save({ defaultDialect: e.target.value }, '默认方言已保存'); } },
                  data.dialects.map(function (d) { return h('option', { key: d.id, value: d.id }, d.label + '（' + d.id + '）'); })
                ),
                h('span', { className: 'sp-hint' }, '工作台提示词预览使用的方言。')
              ),
              h('div', { className: 'sp-field' }, h('span', { className: 'sp-label' }, '默认投影'),
                h(Segmented, { value: prefs.defaultProjection, options: PROJECTIONS.map(function (p) { return { value: p[0], label: p[1] }; }), disabled: saving, onChange: function (v) { save({ defaultProjection: v }, '默认投影已保存'); } }),
                h('span', { className: 'sp-hint' }, '工作台初始显示的投影形式（表单 / 文本 DAG / Mermaid）。')
              )
            )
          ),
          h(Card, { title: '编译与诊断' },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
              h('div', null,
                h(Toggle, { checked: prefs.strictByDefault === true, disabled: saving, label: '工作台编译预览默认开启 strict（严格模式）', onChange: function (v) { save({ strictByDefault: v }, 'strict 默认值已保存'); } }),
                h('div', { className: 'sp-hint', style: { marginTop: '4px' } }, 'strict 会把否定式指令超限等警告升级为错误。只影响工作台预览，不改变 DSH 工具的参数默认值。')
              ),
              h('div', null,
                h(Toggle, { checked: prefs.showDiagnostics === true, disabled: saving, label: '在工作台显示诊断详情', onChange: function (v) { save({ showDiagnostics: v }, '诊断显示已保存'); } }),
                h('div', { className: 'sp-hint', style: { marginTop: '4px' } }, '展示完整 contractHash / irDigest / promptDigest / manifest 版本等原始字段。')
              )
            )
          ),
          h(Card, { title: '恢复默认' },
            h('div', { className: 'sp-row between' },
              h('span', { className: 'sp-small' }, '把上面的六项偏好恢复为出厂默认值（不影响模板、IR 或任何 DSH 配置）。'),
              h('button', { type: 'button', className: 'sp-btn danger', disabled: saving, onClick: function () { props.resetPrefs(); } }, '恢复默认偏好')
            )
          ),
          h(Card, { title: '存储信息' },
            h('dl', { className: 'sp-kv' },
              h('dt', null, '偏好文件'), h('dd', { className: 'sp-mono' }, meta.file || '—'),
              h('dt', null, '存在'), h('dd', null, meta.exists ? '是' : '否（使用默认值）')
            ),
            meta.error ? h('div', { style: { marginTop: '8px' } }, h(Msg, { kind: 'err' }, meta.error)) : null
          )
        );
      }

      // ---------------------------------------------------------------- Dialects
      function DialectsTab(props) {
        var data = props.data;
        var custom = data.customDialects || { count: 0, ids: [], errors: [], dir: '' };
        var currentDefault = props.prefs.defaultDialect;
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          h(Card, { title: '内置方言（' + data.dialects.length + '）', extra: h('span', { className: 'sp-small' }, '纯数据驱动 · 契约一致') },
            h('div', { className: 'sp-grid' },
              data.dialects.map(function (d) {
                var isDefault = d.id === currentDefault;
                return h('div', { key: d.id, className: 'sp-node' },
                  h('div', { className: 'sp-node-title' },
                    h('span', null, d.label),
                    h(Pill, { tone: 'accent' }, d.id),
                    isDefault ? h(Pill, { tone: 'ok' }, '默认') : null
                  ),
                  h('div', { className: 'sp-small sp-mono', style: { marginTop: '2px' } }, d.targetModelFamily || d.id),
                  h('div', { className: 'sp-small', style: { marginTop: '6px' } }, d.description || ''),
                  d.tone ? h('div', { className: 'sp-small', style: { marginTop: '6px' } }, '语气：' + d.tone) : null,
                  h('div', { className: 'sp-row', style: { marginTop: '8px' } },
                    h('button', { type: 'button', className: 'sp-btn' + (isDefault ? '' : ' primary'), disabled: isDefault || props.saving, onClick: function () { props.savePrefs({ defaultDialect: d.id }, '默认方言已设为 ' + d.label); } }, isDefault ? '当前默认' : '设为默认')
                  ),
                  (d.rules && d.rules.length > 0) ? h('details', { className: 'sp-details', style: { marginTop: '8px' } },
                    h('summary', null, '规则与输出契约（' + d.rules.length + ' + ' + ((d.outputContract && d.outputContract.length) || 0) + '）'),
                    h('ul', { className: 'sp-list' }, (d.rules || []).map(function (r, i) { return h('li', { key: 'r' + i }, r); })),
                    (d.outputContract && d.outputContract.length > 0) ? h('div', { className: 'sp-small', style: { marginTop: '4px' } }, h('strong', null, '输出契约'), h('ul', { className: 'sp-list' }, d.outputContract.map(function (r, i) { return h('li', { key: 'o' + i }, r); }))) : null
                  ) : null
                );
              })
            )
          ),
          h(Card, { title: '自定义方言', extra: h(Pill, { tone: custom.ok === false ? 'err' : custom.count > 0 ? 'ok' : undefined }, custom.count + ' 个') },
            h('div', { className: 'sp-small' }, '默认目录（只读 *.json，不执行代码）：'),
            h('div', { className: 'sp-small sp-mono', style: { wordBreak: 'break-all', marginBottom: '8px' } }, custom.dir || '—'),
            custom.ids && custom.ids.length > 0 ? h('div', { className: 'sp-row' }, custom.ids.map(function (id) { return h(Pill, { key: id, tone: 'accent' }, id); })) : h('div', { className: 'sp-small' }, '当前没有通过校验的自定义方言。把自定义方言 JSON 放进上述目录即可加载；字段完整 + 契约一致性两项检查都必须通过。'),
            custom.errors && custom.errors.length > 0 ? h('div', { style: { marginTop: '10px' } }, h('div', { className: 'sp-label', style: { marginBottom: '4px' } }, '加载错误'), h(DiagList, { items: custom.errors })) : null
          )
        );
      }

      // ---------------------------------------------------------------- Templates
      function TemplatesTab(props) {
        var data = props.data;
        var currentTemplate = props.templatesDefault;
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          h(Card, { title: '启动模板（' + data.templates.length + '）', extra: h('span', { className: 'sp-small' }, 'coarse 层 · 含 intent / contractTests') },
            h('div', { className: 'sp-grid' },
              data.templates.map(function (t) {
                if (t.ok === false) {
                  return h('div', { key: t.id, className: 'sp-node' }, h('div', { className: 'sp-node-title' }, t.id), h(Msg, { kind: 'err' }, '读取失败'));
                }
                var isDefault = t.id === currentTemplate;
                return h('div', { key: t.id, className: 'sp-node' },
                  h('div', { className: 'sp-node-title' },
                    h('span', null, t.name),
                    h(Pill, { tone: 'accent' }, t.id),
                    isDefault ? h(Pill, { tone: 'ok' }, '默认') : null
                  ),
                  h('div', { className: 'sp-small', style: { marginTop: '6px' } }, t.description || ''),
                  h('div', { className: 'sp-row', style: { marginTop: '8px' } },
                    h(Pill, null, t.nodeCount + ' 节点'),
                    h(Pill, null, t.edgeCount + ' 边'),
                    h(Pill, null, t.joinCount + ' join'),
                    h(Pill, null, t.loopCount + ' 循环'),
                    t.layer ? h(Pill, null, t.layer) : null,
                    t.validationOk ? h(Pill, { tone: 'ok' }, '校验通过') : h(Pill, { tone: 'err' }, '校验失败'),
                    t.gateOk ? h(Pill, { tone: 'ok' }, '门禁通过') : h(Pill, { tone: 'err' }, '门禁未通过')
                  ),
                  (t.tags || []).length > 0 ? h('div', { className: 'sp-row', style: { marginTop: '6px' } }, t.tags.map(function (tag) { return h(Pill, { key: tag }, '#' + tag); })) : null,
                  h('div', { className: 'sp-small sp-mono', style: { marginTop: '6px', wordBreak: 'break-all' } }, t.contractHash || ''),
                  h('div', { className: 'sp-row', style: { marginTop: '8px' } },
                    h('button', { type: 'button', className: 'sp-btn primary', onClick: function () { props.onOpenWorkbench(t.id); } }, '在工作台打开'),
                    h('button', { type: 'button', className: 'sp-btn', disabled: isDefault || props.saving, onClick: function () { props.savePrefs({ defaultTemplate: t.id }, '默认模板已设为 ' + t.name); } }, isDefault ? '当前默认' : '设为默认模板')
                  )
                );
              })
            )
          )
        );
      }

      // ---------------------------------------------------------------- Org
      function OrgTab(props) {
        var data = props.data;
        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
          h(Card, { title: 'org 层模式（' + data.orgPatterns.length + '）', extra: h('span', { className: 'sp-small' }, 'org 不进 contractHash · 换 org 不改 flow 图') },
            h('div', { className: 'sp-grid' },
              data.orgPatterns.map(function (o) {
                return h('div', { key: o.id, className: 'sp-node' },
                  h('div', { className: 'sp-node-title' }, h('span', null, o.label || o.id), h(Pill, { tone: 'accent' }, o.id)),
                  h('div', { className: 'sp-small', style: { marginTop: '6px' } }, '适配：' + (o.fit || '—')),
                  h('div', { className: 'sp-small', style: { marginTop: '4px' } }, o.structure || ''),
                  h('div', { className: 'sp-row', style: { marginTop: '8px' } },
                    (o.roles || []).map(function (r) { return h(Pill, { key: 'role-' + r }, '角色 · ' + r); })
                  ),
                  (o.phases || []).length > 0 ? h('div', { className: 'sp-row', style: { marginTop: '4px' } }, o.phases.map(function (p) { return h(Pill, { key: 'phase-' + p }, '阶段 · ' + p); })) : h('div', { className: 'sp-small', style: { marginTop: '4px' } }, '无阶段划分'),
                  h('div', { className: 'sp-small', style: { marginTop: '8px' } },
                    '裁判：' + (o.judge ? o.judge : '无') + (o.rework ? ' · 返工上限 ' + o.rework.maxTimes + ' 次，超限升级 human_gate（backTo: ' + o.rework.backTo + '）' : ' · 无返工上限配置')
                  )
                );
              })
            )
          ),
          h(Card, { title: '说明' },
            h('ul', { className: 'sp-list' },
              h('li', null, 'org 通过 node.role 与 isJudge 和 flow 图桥接；无角色归属、裁判同角色生产、裁判作为生产方上级都会被 validateOrg 拒绝。'),
              h('li', null, '运行时 requestRework 达到 maxTimes 后自动升级为人工裁决（resumeGate 解除）；intervene 支持改派 / 强制切阶段 / 接管 / 切换 org，写入审计并可重放。'),
              h('li', null, 'council 的权重与计票（council-v1）是纯函数库：computeCouncilWeights / tallyCouncilVotes；平票返回 escalatedToHumanGate 标志。')
            )
          )
        );
      }

      // ---------------------------------------------------------------- Root
      function SpinnerSettings() {
        var [data, setData] = useState(null);
        var [prefs, setPrefs] = useState(null);
        var [tab, setTab] = useState('overview');
        var [loadError, setLoadError] = useState('');
        var [feedback, setFeedback] = useState(null);
        var [busy, setBusy] = useState(false);
        var [saving, setSaving] = useState(false);
        var [work, setWork] = useState({ template: 'feature-slice', dialect: 'deepseek', strict: false, projection: 'form' });
        var initialized = useRef(false);

        var load = useCallback(function () {
          setBusy(true);
          setLoadError('');
          api(API.overview).then(function (res) {
            setData(res);
            setPrefs(res.preferences);
            if (!initialized.current) {
              initialized.current = true;
              var p = res.preferences;
              setTab(p.defaultTab || 'overview');
              setWork({ template: p.defaultTemplate || 'feature-slice', dialect: p.defaultDialect || 'deepseek', strict: p.strictByDefault === true, projection: p.defaultProjection || 'form' });
            }
          }, function (e) { setLoadError(errText(e)); }).then(function () { setBusy(false); });
        }, []);
        useEffect(function () { load(); }, [load]);

        var savePrefs = useCallback(function (patch, okMsg) {
          setSaving(true);
          setFeedback(null);
          return api(API.preferences, { patch: patch }).then(function (res) {
            setPrefs(res.preferences);
            setData(function (prev) { return prev ? Object.assign({}, prev, { preferences: res.preferences, preferencesMeta: Object.assign({}, prev.preferencesMeta, { exists: true, error: null }) }) : prev; });
            setFeedback({ kind: 'ok', text: (okMsg || '已保存') });
            return true;
          }, function (e) { setFeedback({ kind: 'err', text: '保存失败：' + errText(e) }); return false; }).then(function (ok) { setSaving(false); return ok; });
        }, []);
        var resetPrefs = useCallback(function () {
          setSaving(true);
          setFeedback(null);
          return api(API.preferences, { reset: true }).then(function (res) {
            setPrefs(res.preferences);
            setData(function (prev) { return prev ? Object.assign({}, prev, { preferences: res.preferences, preferencesMeta: Object.assign({}, prev.preferencesMeta, { exists: true, error: null }) }) : prev; });
            setFeedback({ kind: 'ok', text: '已恢复默认偏好' });
            return true;
          }, function (e) { setFeedback({ kind: 'err', text: '重置失败：' + errText(e) }); return false; }).then(function (ok) { setSaving(false); return ok; });
        }, []);
        var goTab = useCallback(function (id) { setFeedback(null); setTab(id); }, []);
        var openWorkbench = useCallback(function (templateId) {
          setWork(function (prev) { return Object.assign({}, prev, { template: templateId }); });
          setTab('workbench');
        }, []);

        var style = h('style', { key: 'sp-style' }, CSS);
        var header = h('div', { className: 'sp-header' },
          h('div', null,
            h('h2', { className: 'sp-title' }, 'dsh-spinner', data ? h('span', { className: 'sp-pill accent', style: { marginLeft: '8px', verticalAlign: 'middle' } }, 'v' + data.plugin.version) : null),
            h('div', { className: 'sp-sub' }, '编排编译器与能力治理 · 设置与工作台（只读预览，不改 IR、不调模型）')
          ),
          h('div', { className: 'sp-row' },
            busy ? h('span', { className: 'sp-small' }, '刷新中…') : null,
            h('button', { type: 'button', className: 'sp-btn', disabled: busy, onClick: load }, '刷新')
          )
        );

        if (!data && !loadError) {
          return h('div', { className: 'sp-root' }, style, header, h(Card, null, h('div', { className: 'sp-sub' }, '正在加载 dsh-spinner 设置…')));
        }
        if (!data && loadError) {
          return h('div', { className: 'sp-root' }, style, header, h(Msg, { kind: 'err' }, '加载失败：' + loadError), h('div', null, h('button', { type: 'button', className: 'sp-btn', onClick: load }, '重试')));
        }
        var currentPrefs = prefs || data.preferences;
        var content;
        if (tab === 'overview') content = h(OverviewTab, { data: data, goTab: goTab });
        else if (tab === 'workbench') content = h(WorkbenchTab, { work: work, setWork: setWork, templates: data.templates, dialects: data.dialects, showDiagnostics: currentPrefs.showDiagnostics === true });
        else if (tab === 'preferences') content = h(PreferencesTab, { data: data, prefs: currentPrefs, saving: saving, savePrefs: savePrefs, resetPrefs: resetPrefs });
        else if (tab === 'dialects') content = h(DialectsTab, { data: data, prefs: currentPrefs, saving: saving, savePrefs: savePrefs });
        else if (tab === 'templates') content = h(TemplatesTab, { data: data, templatesDefault: currentPrefs.defaultTemplate, saving: saving, savePrefs: savePrefs, onOpenWorkbench: openWorkbench });
        else content = h(OrgTab, { data: data });

        return h('div', { className: 'sp-root' },
          style,
          header,
          h('div', { className: 'sp-tabs', role: 'tablist' },
            TABS.map(function (t) {
              var active = tab === t[0];
              return h('button', { key: t[0], type: 'button', role: 'tab', 'aria-selected': active ? 'true' : 'false', className: 'sp-tab' + (active ? ' active' : ''), onClick: function () { goTab(t[0]); } }, t[1]);
            })
          ),
          feedback ? h(Msg, { kind: feedback.kind === 'err' ? 'err' : 'ok' }, feedback.text) : null,
          content
        );
      }

      // =====================================================================
      // P5a：只读编排画布（会话顶部「画布」标签页 · conversation.view）
      // 只读预览 + 可交互查看：拖动节点 / 平移 / 缩放只改视图与布局坐标，不改 IR。
      // =====================================================================
      var CANVAS_TEMPLATE_OPTIONS = [
        ['feature-slice', '功能切片交付'],
        ['repair-review-merge', '修复审阅合并'],
        ['research-brief', '研究简报']
      ];
      var CANVAS_CAT_LABEL = { atom: '步骤', input: '输入', output: '输出', branch: '分支', join: '汇合', human: '人工', loop: '循环' };
      var CANVAS_CAT_ORDER = ['atom', 'input', 'output', 'branch', 'join', 'human', 'loop'];
      var CANVAS_EDGE_COLORS = { data: '#94a3b8', branch: '#d97706', join: '#7c3aed', loop: '#ea580c' };

      var CANVAS_CSS = [
        '.sp-cv-root{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5;background:var(--dsw-alias-bg-base,#f8fafc);}',
        '.sp-cv-root *{box-sizing:border-box;}',
        '.sp-cv-header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);}',
        '.sp-cv-title{margin:0;font-size:15px;font-weight:650;display:flex;align-items:center;gap:8px;line-height:1.3;}',
        '.sp-cv-select{width:auto;min-width:168px;padding:4px 8px;font-size:12px;}',
        '.sp-cv-spacer{flex:1 1 auto;}',
        '.sp-cv-body{flex:1 1 auto;display:flex;min-height:0;min-width:0;position:relative;}',
        '.sp-cv-viewport{position:relative;flex:1 1 auto;min-width:0;overflow:hidden;background-color:var(--dsw-alias-bg-base,#f8fafc);background-image:radial-gradient(circle,rgba(127,127,127,.24) 1px,transparent 1.2px);background-size:22px 22px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;}',
        '.sp-cv-viewport.panning{cursor:grabbing;}',
        '.sp-cv-svg{display:block;width:100%;height:100%;}',
        '.sp-cv-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;}',
        '.sp-cv-inspector{flex:0 0 324px;max-width:38%;min-width:250px;border-left:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);overflow:auto;padding:12px 14px 20px;display:flex;flex-direction:column;gap:10px;}',
        '.sp-cv-ins-title{font-size:14px;font-weight:650;display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0;}',
        '.sp-cv-sec{font-size:11px;font-weight:650;color:var(--dsw-alias-label-secondary,#6b7280);letter-spacing:.3px;margin:6px 0 0;}',
        '.sp-cv-kv{display:grid;grid-template-columns:max-content 1fr;gap:3px 10px;font-size:12px;margin:0;}',
        '.sp-cv-kv dt{color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-cv-kv dd{margin:0;word-break:break-word;}',
        '.sp-cv-ports{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:11px;}',
        '.sp-cv-port-col{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:6px 8px;background:var(--dsw-alias-bg-layer-2,#f9fafb);min-width:0;}',
        '.sp-cv-port-col .hd{font-weight:600;margin-bottom:2px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-cv-port-col .it{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
        '.sp-cv-errline{display:flex;gap:6px;align-items:flex-start;border-radius:8px;padding:6px 8px;font-size:11.5px;background:rgba(185,28,28,.07);color:var(--dsw-alias-state-error-primary,#b91c1c);border:1px solid rgba(185,28,28,.22);cursor:pointer;text-align:left;width:100%;font-family:inherit;line-height:1.45;}',
        '.sp-cv-errline.warn{background:rgba(180,83,9,.08);color:#b45309;border-color:rgba(180,83,9,.25);}',
        '.sp-cv-raw{max-height:220px;font-size:11px;}',
        '.sp-cv-node{cursor:default;}',
        '.sp-cv-node-bg{fill:var(--dsw-alias-bg-layer-1,#ffffff);stroke:var(--dsw-alias-border-l2,#94a3b8);stroke-width:1.2;filter:drop-shadow(0 1px 2px rgba(0,0,0,.12));}',
        '.sp-cv-node:hover .sp-cv-node-bg{stroke:var(--sp-cat,#64748b);}',
        '.sp-cv-node.selected .sp-cv-node-bg{stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:2.2;}',
        '.sp-cv-node.has-error .sp-cv-node-bg{stroke:var(--dsw-alias-state-error-primary,#b91c1c);stroke-width:2;}',
        '.sp-cv-node-title{font-size:12.5px;font-weight:650;fill:var(--dsw-alias-label-primary,#111827);}',
        '.sp-cv-node-sub{font-size:9.8px;fill:var(--dsw-alias-label-secondary,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
        '.sp-cv-node-badge{font-size:9.3px;fill:var(--dsw-alias-label-secondary,#64748b);}',
        '.sp-cv-node-err{font-size:9.5px;fill:var(--dsw-alias-state-error-primary,#b91c1c);font-weight:600;}',
        '.sp-cv-port{fill:var(--dsw-alias-bg-layer-1,#ffffff);stroke:var(--sp-cat,#64748b);stroke-width:1.4;}',
        '.sp-cv-edge{fill:none;stroke:#94a3b8;stroke-width:1.4;}',
        '.sp-cv-edge.branch{stroke:#d97706;stroke-width:1.6;stroke-dasharray:5 4;}',
        '.sp-cv-edge.join{stroke:#7c3aed;stroke-width:1.5;}',
        '.sp-cv-edge.loop{stroke:#ea580c;stroke-width:1.8;stroke-dasharray:8 4;}',
        '.sp-cv-edge.selected{stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:2.4;stroke-dasharray:none;}',
        '.sp-cv-edge-hit{fill:none;stroke:transparent;stroke-width:14;pointer-events:stroke;cursor:pointer;}',
        '.sp-cv-edge-label-bg{fill:var(--dsw-alias-bg-base,#ffffff);stroke:var(--dsw-alias-border-l1,#d1d5db);stroke-width:1;}',
        '.sp-cv-edge-label{font-size:9.5px;fill:var(--dsw-alias-label-secondary,#475569);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
        '.sp-cv-cat-atom{--sp-cat:#64748b;} .sp-cv-cat-input{--sp-cat:#0284c7;} .sp-cv-cat-output{--sp-cat:#0f766e;} .sp-cv-cat-branch{--sp-cat:#d97706;} .sp-cv-cat-join{--sp-cat:#7c3aed;} .sp-cv-cat-human{--sp-cat:#db2777;} .sp-cv-cat-loop{--sp-cat:#ea580c;}',
        '.sp-cv-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--sp-cat,#64748b);margin-right:4px;}',
        '.sp-cv-legend{position:absolute;left:12px;bottom:12px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;max-width:calc(100% - 260px);padding:5px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);opacity:.94;font-size:11px;color:var(--dsw-alias-label-secondary,#64748b);pointer-events:none;}',
        '.sp-cv-zoom{position:absolute;right:12px;top:12px;display:flex;gap:4px;align-items:center;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);box-shadow:0 2px 8px rgba(0,0,0,.12);z-index:2;}',
        '.sp-cv-zoom .sp-btn{padding:2px 8px;font-size:11px;}',
        '.sp-cv-zoom-val{font-size:11px;min-width:38px;text-align:center;color:var(--dsw-alias-label-secondary,#64748b);font-variant-numeric:tabular-nums;}',
        '.sp-cv-hint{font-size:11px;color:var(--dsw-alias-label-secondary,#64748b);margin:0;}',
        '.sp-cv-chiprow{display:flex;gap:6px;flex-wrap:wrap;align-items:center;}',
        '.sp-cv-statgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;font-size:12px;}',
        '.sp-cv-statgrid .cell{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:5px 8px;background:var(--dsw-alias-bg-layer-2,#f9fafb);min-width:0;}',
        '.sp-cv-statgrid .n{font-weight:650;font-size:14px;}',
        '.sp-cv-statgrid .k{font-size:10.5px;color:var(--dsw-alias-label-secondary,#6b7280);}'
      ].join('\n');

      function canvasTruncate(text, max) {
        var s = String(text === undefined || text === null ? '' : text);
        return s.length > max ? s.slice(0, max - 1) + '…' : s;
      }
      function canvasAnchorY(count, index) {
        if (!count || count <= 1) return 0.5;
        return 0.26 + 0.48 * (Math.max(0, Math.min(count - 1, index)) / (count - 1));
      }
      function canvasAnchorPoint(node, portName, isInput, hintIndex) {
        var ports = isInput ? node.inputs : node.outputs;
        var idx = -1;
        for (var i = 0; i < ports.length; i += 1) { if (ports[i].name === portName) { idx = i; break; } }
        if (idx < 0 && typeof hintIndex === 'number' && hintIndex >= 0) idx = hintIndex;
        if (idx < 0) idx = 0;
        return { x: isInput ? node.x : node.x + node.width, y: node.y + node.height * canvasAnchorY(ports.length, idx) };
      }
      function canvasEdgeGeometry(edge, nodeMap) {
        var from = nodeMap[edge.from.node];
        var to = nodeMap[edge.to.node];
        if (!from || !to) return null;
        var p1 = canvasAnchorPoint(from, edge.from.port, false, edge.fromPortIndex);
        var p2 = canvasAnchorPoint(to, edge.to.port, true, edge.toPortIndex);
        var dx = Math.abs(p2.x - p1.x);
        if (p2.x < p1.x + 24) {
          var bend = edge.variant === 'loop' ? 58 : 34;
          var bx1 = p1.x + Math.min(90, dx * 0.5 + 30);
          var bx2 = p2.x - Math.min(90, dx * 0.5 + 30);
          return {
            d: 'M ' + p1.x + ' ' + p1.y + ' C ' + bx1 + ' ' + (p1.y + bend) + ', ' + bx2 + ' ' + (p2.y + bend) + ', ' + p2.x + ' ' + p2.y,
            labelX: (p1.x + 3 * bx1 + 3 * bx2 + p2.x) / 8,
            labelY: (p1.y + 3 * (p1.y + bend) + 3 * (p2.y + bend) + p2.y) / 8
          };
        }
        var off = Math.max(30, dx * 0.38);
        var cx = p1.x + off;
        var cy = p1.y;
        var ex = p2.x - off;
        var ey = p2.y;
        return {
          d: 'M ' + p1.x + ' ' + p1.y + ' C ' + cx + ' ' + cy + ', ' + ex + ' ' + ey + ', ' + p2.x + ' ' + p2.y,
          labelX: (p1.x + 3 * cx + 3 * ex + p2.x) / 8,
          labelY: (p1.y + 3 * cy + 3 * ey + p2.y) / 8
        };
      }

      function SpinnerCanvas() {
        var templateState = useState('feature-slice');
        var templateId = templateState[0], setTemplateId = templateState[1];
        var canvasState = useState(null);
        var canvas = canvasState[0], setCanvas = canvasState[1];
        var loadingState = useState(false);
        var loading = loadingState[0], setLoading = loadingState[1];
        var errorState = useState(null);
        var error = errorState[0], setError = errorState[1];
        var selectionState = useState(null);
        var selection = selectionState[0], setSelection = selectionState[1];
        var viewState = useState({ x: 24, y: 24, k: 0.8 });
        var view = viewState[0], setView = viewState[1];
        var positionsState = useState({});
        var positions = positionsState[0], setPositions = positionsState[1];
        var noteState = useState('');
        var note = noteState[0], setNote = noteState[1];
        var panningState = useState(false);
        var panning = panningState[0], setPanning = panningState[1];
        var vpRef = useRef(null);
        var positionsRef = useRef({});
        var dragRef = useRef(null);
        var panRef = useRef(null);
        var requestSeq = useRef(0);
        var pendingFit = useRef(null);

        function fitCanvas(model, overrides) {
          var vp = vpRef.current;
          if (!vp || !model || !model.nodes || model.nodes.length === 0) return;
          var w = vp.clientWidth || 900;
          var h = vp.clientHeight || 620;
          var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          model.nodes.forEach(function (n) {
            var p = overrides && overrides[n.id] ? overrides[n.id] : n;
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x + n.width);
            maxY = Math.max(maxY, p.y + n.height);
          });
          if (!isFinite(minX)) return;
          var pad = 44;
          var bw = maxX - minX + pad * 2;
          var bh = maxY - minY + pad * 2;
          var k = Math.min(w / bw, h / bh, 1);
          k = Math.max(0.25, Math.min(2, Math.round(k * 100) / 100));
          var x = (w - bw * k) / 2 - (minX - pad) * k;
          var y = (h - bh * k) / 2 - (minY - pad) * k;
          setView({ x: Math.round(x), y: Math.round(y), k: k });
        }

        var loadCanvas = useCallback(function (id) {
          var seq = requestSeq.current + 1;
          requestSeq.current = seq;
          setLoading(true);
          setError(null);
          setNote('');
          api(API.canvas, { template: id }).then(function (res) {
            if (seq !== requestSeq.current) return;
            positionsRef.current = {};
            dragRef.current = null;
            panRef.current = null;
            setPositions({});
            setSelection(null);
            setCanvas(res.canvas);
            setLoading(false);
            pendingFit.current = res.canvas;
          }, function (e) {
            if (seq !== requestSeq.current) return;
            setLoading(false);
            setError(errText(e));
          });
        }, []);

        useEffect(function () { loadCanvas(templateId); }, [templateId, loadCanvas]);

        useEffect(function () {
          if (pendingFit.current && vpRef.current) {
            var model = pendingFit.current;
            var timer = setTimeout(function () {
              pendingFit.current = null;
              fitCanvas(model, positionsRef.current);
            }, 30);
            return function () { clearTimeout(timer); };
          }
        }, [canvas]);

        useEffect(function () {
          var el = vpRef.current;
          if (!el || !canvas || typeof el.addEventListener !== 'function') return;
          function onWheel(ev) {
            ev.preventDefault();
            var rect = el.getBoundingClientRect();
            var mx = ev.clientX - rect.left;
            var my = ev.clientY - rect.top;
            var factor = Math.exp(-ev.deltaY * 0.0015);
            setView(function (v) {
              var k2 = Math.max(0.25, Math.min(2.5, v.k * factor));
              var wx = (mx - v.x) / v.k;
              var wy = (my - v.y) / v.k;
              return { x: mx - wx * k2, y: my - wy * k2, k: k2 };
            });
          }
          el.addEventListener('wheel', onWheel, { passive: false });
          return function () { el.removeEventListener('wheel', onWheel); };
        }, [canvas]);

        function zoomBy(factor) {
          var vp = vpRef.current;
          var w = vp ? vp.clientWidth : 800;
          var h = vp ? vp.clientHeight : 600;
          setView(function (v) {
            var k = Math.max(0.25, Math.min(2.5, v.k * factor));
            var wx = (w / 2 - v.x) / v.k;
            var wy = (h / 2 - v.y) / v.k;
            return { x: w / 2 - wx * k, y: h / 2 - wy * k, k: k };
          });
        }
        function doFit() { if (canvas) fitCanvas(canvas, positions); }

        function allPositions() {
          var out = {};
          if (!canvas) return out;
          canvas.nodes.forEach(function (n) {
            var p = positionsRef.current[n.id];
            out[n.id] = p ? { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 } : { x: n.x, y: n.y };
          });
          return out;
        }
        function saveLayout() {
          if (!canvas) return;
          api(API.canvasLayout, { template: templateId, positions: allPositions() }).then(function () {
            setNote('布局已保存（仅坐标，不改 IR）');
          }, function (e) {
            setNote('布局保存失败：' + errText(e));
          });
        }
        function resetLayout() {
          api(API.canvasLayout, { template: templateId, clear: true }).then(function () {
            loadCanvas(templateId);
            setNote('已重排：恢复自动分层');
          }, function (e) {
            setNote('重排失败：' + errText(e));
          });
        }

        function onSvgPointerDown(ev) {
          if (ev.button !== 0) return;
          try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
          panRef.current = { sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
          setPanning(true);
          setSelection(null);
        }
        function onSvgPointerMove(ev) {
          var p = panRef.current;
          if (!p) return;
          setView(function (v) { return { x: p.vx + (ev.clientX - p.sx), y: p.vy + (ev.clientY - p.sy), k: v.k }; });
        }
        function endPan() {
          if (!panRef.current) return;
          panRef.current = null;
          setPanning(false);
        }
        function nodeDown(ev, node) {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
          var cur = positionsRef.current[node.id] || { x: node.x, y: node.y };
          dragRef.current = { id: node.id, sx: ev.clientX, sy: ev.clientY, ox: cur.x, oy: cur.y, moved: false };
          setSelection({ type: 'node', id: node.id });
        }
        function nodeMove(ev, node) {
          var d = dragRef.current;
          if (!d || d.id !== node.id) return;
          if (Math.abs(ev.clientX - d.sx) + Math.abs(ev.clientY - d.sy) > 3) d.moved = true;
          var dx = (ev.clientX - d.sx) / view.k;
          var dy = (ev.clientY - d.sy) / view.k;
          var next = Object.assign({}, positionsRef.current);
          next[node.id] = { x: d.ox + dx, y: d.oy + dy };
          positionsRef.current = next;
          setPositions(next);
        }
        function nodeUp(ev, node) {
          var d = dragRef.current;
          if (!d || d.id !== node.id) return;
          dragRef.current = null;
          if (d.moved) saveLayout();
        }

        function rawBlock(obj) {
          return h('details', { className: 'sp-details sp-cv-raw' },
            h('summary', null, '原始 JSON（只读）'),
            h('pre', { className: 'sp-code' }, JSON.stringify(obj, null, 2))
          );
        }
        function portCols(node) {
          function col(title, ports, prefix) {
            return h('div', { className: 'sp-cv-port-col', key: prefix },
              h('div', { className: 'hd' }, title + ' ' + ports.length),
              ports.length > 0 ? ports.map(function (p) {
                return h('div', { key: prefix + p.name, className: 'it', title: p.name + ': ' + p.type + (p.required ? '（必填）' : '') }, (p.required ? '* ' : '') + p.name + ' : ' + p.type);
              }) : h('div', { className: 'sp-small' }, '无')
            );
          }
          return h('div', { className: 'sp-cv-ports' }, col('输入', node.inputs, 'in-'), col('输出', node.outputs, 'out-'));
        }
        function errorRow(e, warn) {
          var clickable = !!e.nodeId;
          var props = { key: (warn ? 'w-' : 'e-') + e.code + '-' + e.path, className: 'sp-cv-errline' + (warn ? ' warn' : ''), title: e.path || '' };
          if (clickable) { props.type = 'button'; props.onClick = function () { setSelection({ type: 'node', id: e.nodeId }); }; }
          return h(clickable ? 'button' : 'div', props,
            h('span', null, warn ? '△' : '⚠'),
            h('span', null, e.code + (e.nodeId ? ' · ' + e.nodeId : '') + (e.path ? ' [' + e.path + ']' : '') + '：' + e.message)
          );
        }
        function nodeInspector(node) {
          var errs = (canvas ? canvas.validation.errors : []).filter(function (e) { return e.nodeId === node.id; });
          var warns = (canvas ? canvas.validation.warnings : []).filter(function (w) { return w.nodeId === node.id; });
          var kv = [];
          kv.push(h('dt', { key: 'dt-kind' }, 'kind'), h('dd', { key: 'dd-kind' }, node.kind + (node.impl ? ' · ' + node.impl : '')));
          kv.push(h('dt', { key: 'dt-layer' }, '层 / 坐标'), h('dd', { key: 'dd-layer' }, 'L' + node.layer + ' · ' + Math.round(node.x) + ', ' + Math.round(node.y)));
          kv.push(h('dt', { key: 'dt-role' }, '角色 / 裁判'), h('dd', { key: 'dd-role' }, (node.roleName || node.role || '—') + (node.isJudge ? ' · ★ judge' : '')));
          if (node.join) kv.push(h('dt', { key: 'dt-join' }, 'join'), h('dd', { key: 'dd-join' }, JSON.stringify(node.join)));
          if (node.onError) kv.push(h('dt', { key: 'dt-onerr' }, 'onError'), h('dd', { key: 'dd-onerr' }, JSON.stringify(node.onError)));
          if (node.bounds) kv.push(h('dt', { key: 'dt-bounds' }, 'bounds'), h('dd', { key: 'dd-bounds' }, JSON.stringify(node.bounds)));
          if (node.isolation) kv.push(h('dt', { key: 'dt-isolation' }, 'isolation'), h('dd', { key: 'dd-isolation' }, JSON.stringify(node.isolation)));
          return h('div', null,
            h('h3', { className: 'sp-cv-ins-title' }, node.label, h('span', { className: 'sp-pill' }, CANVAS_CAT_LABEL[node.category] || node.category)),
            h('div', { className: 'sp-cv-chiprow' },
              h('span', { className: 'sp-pill accent' }, node.id),
              node.roleName ? h('span', { className: 'sp-pill' }, '角色 ' + node.roleName) : null,
              node.isJudge ? h('span', { className: 'sp-pill' }, '★ judge') : null,
              node.isOutput ? h('span', { className: 'sp-pill ok' }, '输出节点') : null,
              node.hasOutputMapping ? h('span', { className: 'sp-pill' }, 'outputMapping') : null
            ),
            node.intent && node.intent.goal ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '意图'),
              h('div', { className: 'sp-pre' }, node.intent.goal)
            ) : null,
            node.intent && node.intent.acceptance ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '验收'),
              h('div', { className: 'sp-pre sp-small' }, Array.isArray(node.intent.acceptance) ? node.intent.acceptance.join('\n') : String(node.intent.acceptance))
            ) : null,
            h('div', { className: 'sp-cv-sec' }, '节点字段'),
            h('dl', { className: 'sp-cv-kv' }, kv),
            h('div', { className: 'sp-cv-sec' }, '端口（Schema）'),
            portCols(node),
            node.cases && node.cases.length ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '分支条件'),
              node.cases.map(function (c, i) {
                return h('div', { key: 'case-' + i, className: 'sp-small sp-mono' }, String(c.port) + ' ← ' + String(c.condition) + (node.elsePort === c.port ? '  (else)' : ''));
              })
            ) : null,
            errs.length > 0 || warns.length > 0 ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '校验定位 · 本节点'),
              errs.map(function (e) { return errorRow(e, false); }),
              warns.map(function (w) { return errorRow(w, true); })
            ) : null,
            rawBlock(node.raw)
          );
        }
        function edgeInspector(edge) {
          return h('div', null,
            h('h3', { className: 'sp-cv-ins-title' }, '边 ', h('span', { className: 'sp-pill accent' }, edge.id), h('span', { className: 'sp-pill' }, edge.variant)),
            h('dl', { className: 'sp-cv-kv' },
              h('dt', null, 'from'), h('dd', { className: 'sp-mono' }, edge.from.node + '.' + edge.from.port),
              h('dt', null, 'to'), h('dd', { className: 'sp-mono' }, edge.to.node + '.' + edge.to.port),
              h('dt', null, 'kind'), h('dd', null, edge.kind),
              edge.condition !== null ? h('dt', null, 'condition') : null,
              edge.condition !== null ? h('dd', { className: 'sp-mono' }, edge.condition) : null,
              h('dt', null, 'label'), h('dd', null, edge.label || '—')
            ),
            h('p', { className: 'sp-cv-hint' }, edge.variant === 'branch' ? '分支边：来自分支节点的控制输出，按条件选择走哪条边。' : edge.variant === 'loop' ? '循环回边：回到 loop 控制器，受终止条件 / 最大迭代 / 预算约束。' : edge.variant === 'join' ? '汇合入边：进入 join 节点，按 join.strategy 与 outputMapping 汇总。' : '数据边：上游输出端口 → 下游输入端口。'),
            rawBlock(edge.raw)
          );
        }
        function overviewInspector(c) {
          var stats = c.stats;
          return h('div', null,
            h('h3', { className: 'sp-cv-ins-title' }, c.template.name, h('span', { className: 'sp-pill ' + (c.validation.ok ? 'ok' : 'err') }, c.validation.ok ? '校验通过' : '校验失败')),
            h('div', { className: 'sp-sub' }, c.template.description || '未提供描述'),
            h('div', { className: 'sp-cv-chiprow' },
              c.template.tags.map(function (t) { return h('span', { key: t, className: 'sp-pill' }, '#' + t); })
            ),
            h('div', { className: 'sp-cv-statgrid' },
              h('div', { className: 'cell' }, h('div', { className: 'n' }, String(stats.nodes)), h('div', { className: 'k' }, '节点')),
              h('div', { className: 'cell' }, h('div', { className: 'n' }, String(stats.edges)), h('div', { className: 'k' }, '边')),
              h('div', { className: 'cell' }, h('div', { className: 'n' }, String(stats.layers)), h('div', { className: 'k' }, '层（含回边）')),
              h('div', { className: 'cell' }, h('div', { className: 'n' }, stats.branches + ' / ' + stats.joins + ' / ' + stats.humanGates), h('div', { className: 'k' }, '分支 / 汇合 / 人工'))
            ),
            h('p', { className: 'sp-cv-hint' }, '点击节点或边查看详情。滚轮缩放；拖动空白平移；拖节点调整布局（坐标存到插件存储，不改 IR / 契约哈希）。'),
            c.validation.errors.length > 0 || c.validation.warnings.length > 0 ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '校验诊断（点击定位到节点）'),
              c.validation.errors.map(function (e) { return errorRow(e, false); }),
              c.validation.warnings.map(function (w) { return errorRow(w, true); })
            ) : h('div', null, h('div', { className: 'sp-cv-sec' }, '校验诊断'), h('div', { className: 'sp-small' }, 'validateIR：无错误、无警告。')),
            c.org ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, 'org · ' + (c.org.pattern || '未命名模式')),
              h('div', { className: 'sp-small' }, c.org.roles.map(function (r) { return r.name + '(' + r.id + ')'; }).join('、')),
              c.org.judge ? h('div', { className: 'sp-small' }, '裁判：' + String(c.org.judge.roleId) + ' · onlyRead=' + String(c.org.judge.onlyRead)) : null,
              c.org.rework ? h('div', { className: 'sp-small' }, '返工上限：' + String(c.org.rework.maxTimes) + ' · backTo=' + String(c.org.rework.backTo)) : null
            ) : h('div', null, h('div', { className: 'sp-cv-sec' }, 'org 层'), h('div', { className: 'sp-small' }, '此 IR 未声明 org（可在设置页「组织模式」查看五种模式说明）。')),
            c.loops.length > 0 ? h('div', null,
              h('div', { className: 'sp-cv-sec' }, '循环'),
              c.loops.map(function (l) {
                return h('div', { key: l.controller + '-' + (l.id || ''), className: 'sp-small' },
                  (l.id || l.controller) + ' · ' + (l.termination && l.termination.expression ? l.termination.expression : '无终止表达式') + ' · max ' + String(l.maxIterations ?? '—')
                );
              })
            ) : null,
            h('div', { className: 'sp-cv-sec' }, '契约'),
            h('dl', { className: 'sp-cv-kv' },
              h('dt', null, 'contractHash'), h('dd', { className: 'sp-mono', style: { wordBreak: 'break-all' } }, c.contractHash || '—'),
              h('dt', null, 'irDigest'), h('dd', { className: 'sp-mono', style: { wordBreak: 'break-all' } }, c.irDigest || '—'),
              h('dt', null, 'manifest'), h('dd', null, String(c.template.manifestId || '—') + ' · v' + String(c.template.version || '—') + ' · ' + String(c.template.layer || '—'))
            )
          );
        }

        var style = h('style', { key: 'sp-cv-style' }, CSS + '\n' + CANVAS_CSS);
        var header = h('div', { className: 'sp-cv-header' },
          h('h2', { className: 'sp-cv-title' }, 'dsh-spinner 编排画布', h('span', { className: 'sp-pill' }, '只读')),
          h('select', {
            className: 'sp-select sp-cv-select', 'aria-label': '选择 IR 模板', value: templateId, disabled: loading,
            onChange: function (ev) { setTemplateId(ev.target.value); }
          }, CANVAS_TEMPLATE_OPTIONS.map(function (o) { return h('option', { key: o[0], value: o[0] }, o[1] + '（' + o[0] + '）'); })),
          canvas ? h('span', { className: 'sp-pill ' + (canvas.validation.ok ? 'ok' : 'err') }, canvas.validation.ok ? '校验通过' : '校验失败 · ' + canvas.validation.errors.length) : null,
          canvas ? h('span', { className: 'sp-pill' }, canvas.stats.nodes + ' 节点 · ' + canvas.stats.edges + ' 边') : null,
          canvas ? h('span', { className: 'sp-small sp-mono', title: canvas.contractHash || '' }, fmtHash(canvas.contractHash)) : null,
          h('span', { className: 'sp-cv-spacer' }),
          note ? h('span', { className: 'sp-small' }, note) : null,
          h('button', { type: 'button', className: 'sp-btn', disabled: loading, onClick: function () { loadCanvas(templateId); } }, loading ? '加载中…' : '刷新')
        );

        var nodesView = [];
        var nodeMap = {};
        var edgesView = [];
        var edgeLabels = [];
        if (canvas) {
          nodesView = canvas.nodes.map(function (n) { return positions[n.id] ? Object.assign({}, n, positions[n.id]) : n; });
          nodesView.forEach(function (n) { nodeMap[n.id] = n; });
          edgesView = canvas.edges.map(function (edge) {
            var geo = canvasEdgeGeometry(edge, nodeMap);
            if (!geo) return null;
            var active = selection && selection.type === 'edge' && selection.id === edge.id;
            var labelNode = null;
            if ((edge.variant === 'branch' || edge.variant === 'loop') && edge.label) {
              var txt = canvasTruncate(edge.label, 30);
              var lw = Math.max(24, txt.length * 6.1 + 12);
              labelNode = h('g', { key: 'lab', pointerEvents: 'none' },
                h('rect', { x: geo.labelX - lw / 2, y: geo.labelY - 8, width: lw, height: 16, rx: 4, className: 'sp-cv-edge-label-bg' }),
                h('text', { x: geo.labelX, y: geo.labelY + 3.2, textAnchor: 'middle', className: 'sp-cv-edge-label' }, txt)
              );
            }
            if (labelNode) edgeLabels.push(labelNode);
            return h('g', { key: edge.id },
              h('path', { className: 'sp-cv-edge-hit', d: geo.d, onPointerDown: function (ev) { ev.stopPropagation(); }, onClick: function (ev) { ev.stopPropagation(); setSelection({ type: 'edge', id: edge.id }); } }),
              h('path', { className: 'sp-cv-edge ' + edge.variant + (active ? ' selected' : ''), d: geo.d, markerEnd: 'url(#sp-arrow-' + edge.variant + ')' })
            );
          });
        }
        var nodesEls = nodesView.map(function (node) {
          var selected = selection && selection.type === 'node' && selection.id === node.id;
          var cls = 'sp-cv-node sp-cv-cat-' + node.category + (selected ? ' selected' : '') + (node.errorCount > 0 ? ' has-error' : '');
          var badgeText = node.badges && node.badges.length
            ? node.badges.map(function (b) { return b.id === 'judge' ? '★ judge' : (b.id === 'loop' ? '↺ ' + b.label : b.label); }).join(' · ')
            : (node.inputs.length + ' in · ' + node.outputs.length + ' out');
          var dots = [];
          node.inputs.forEach(function (p, i) { dots.push(h('circle', { key: 'pin-' + p.name, cx: 0, cy: canvasAnchorY(node.inputs.length, i) * node.height, r: 2.6, className: 'sp-cv-port' })); });
          node.outputs.forEach(function (p, i) { dots.push(h('circle', { key: 'pout-' + p.name, cx: node.width, cy: canvasAnchorY(node.outputs.length, i) * node.height, r: 2.6, className: 'sp-cv-port' })); });
          return h('g', {
            key: node.id, className: cls, transform: 'translate(' + node.x + ' ' + node.y + ')',
            onPointerDown: function (ev) { nodeDown(ev, node); },
            onPointerMove: function (ev) { nodeMove(ev, node); },
            onPointerUp: function (ev) { nodeUp(ev, node); },
            onPointerCancel: function (ev) { nodeUp(ev, node); },
            onClick: function (ev) { ev.stopPropagation(); setSelection({ type: 'node', id: node.id }); }
          },
            h('title', null, node.id + ' · ' + node.label + (node.intent && node.intent.goal ? '\n' + node.intent.goal : '')),
            h('rect', { className: 'sp-cv-node-bg', x: 0, y: 0, width: node.width, height: node.height, rx: 10 }),
            h('rect', { x: 0, y: 0, width: 5, height: node.height, rx: 2.5, fill: 'var(--sp-cat)' }),
            h('text', { x: 14, y: 22, className: 'sp-cv-node-title' }, canvasTruncate(node.label, 13)),
            h('text', { x: 14, y: 38, className: 'sp-cv-node-sub' }, canvasTruncate(node.id, 26)),
            h('text', { x: 14, y: 56, className: 'sp-cv-node-badge' }, canvasTruncate(badgeText, 28)),
            node.errorCount > 0 ? h('text', { x: 14, y: 73, className: 'sp-cv-node-err' }, '⚠ ' + node.errorCount + ' 个校验问题') : null,
            dots
          );
        });

        var svg = null;
        if (canvas) {
          svg = h('svg', {
            className: 'sp-cv-svg', role: 'img', 'aria-label': 'dsh-spinner 只读编排画布 ' + canvas.template.name,
            onPointerDown: onSvgPointerDown, onPointerMove: onSvgPointerMove, onPointerUp: endPan, onPointerCancel: endPan
          },
            h('defs', null, Object.keys(CANVAS_EDGE_COLORS).map(function (v) {
              return h('marker', { key: v, id: 'sp-arrow-' + v, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
                h('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: CANVAS_EDGE_COLORS[v] })
              );
            })),
            h('g', { transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + view.k + ')' },
              h('g', { className: 'sp-cv-edges' }, edgesView),
              h('g', { className: 'sp-cv-nodes' }, nodesEls),
              h('g', { className: 'sp-cv-edge-labels', pointerEvents: 'none' }, edgeLabels)
            )
          );
        }

        var selNode = selection && selection.type === 'node' && nodeMap[selection.id] ? nodeMap[selection.id] : null;
        var selEdge = selection && selection.type === 'edge' && canvas ? canvas.edges.filter(function (e) { return e.id === selection.id; })[0] || null : null;
        var inspector = null;
        if (canvas) {
          if (selNode) inspector = nodeInspector(selNode);
          else if (selEdge) inspector = edgeInspector(selEdge);
          else inspector = overviewInspector(canvas);
        }

        var legend = canvas ? h('div', { className: 'sp-cv-legend' },
          CANVAS_CAT_ORDER.map(function (c) {
            return h('span', { key: c, className: 'sp-cv-cat-' + c }, h('span', { className: 'sp-cv-dot' }), CANVAS_CAT_LABEL[c]);
          })
        ) : null;
        var zoomBox = canvas ? h('div', { className: 'sp-cv-zoom' },
          h('button', { type: 'button', className: 'sp-btn', title: '缩小', onClick: function () { zoomBy(1 / 1.2); } }, '−'),
          h('span', { className: 'sp-cv-zoom-val' }, Math.round(view.k * 100) + '%'),
          h('button', { type: 'button', className: 'sp-btn', title: '放大', onClick: function () { zoomBy(1.2); } }, '+'),
          h('button', { type: 'button', className: 'sp-btn', title: '适应视图', onClick: doFit }, '适应'),
          h('button', { type: 'button', className: 'sp-btn', title: '恢复 100%', onClick: function () { setView({ x: 24, y: 24, k: 1 }); } }, '100%'),
          h('button', { type: 'button', className: 'sp-btn', title: '清除保存的布局并回到自动分层', onClick: resetLayout }, '重排')
        ) : null;

        return h('div', { className: 'sp-cv-root' },
          style,
          header,
          h('div', { className: 'sp-cv-body' },
            h('div', { ref: vpRef, className: 'sp-cv-viewport' + (panning ? ' panning' : '') },
              !canvas && !error ? h('div', { className: 'sp-cv-center' }, h('div', { className: 'sp-small' }, loading ? '正在加载只读画布…' : '选择模板开始查看')) : null,
              error ? h('div', { className: 'sp-cv-center' },
                h('div', { className: 'sp-msg err' }, '加载画布失败：' + error),
                h('button', { type: 'button', className: 'sp-btn', onClick: function () { loadCanvas(templateId); } }, '重试')
              ) : null,
              svg,
              legend,
              zoomBox
            ),
            inspector ? h('aside', { className: 'sp-cv-inspector' }, inspector) : null
          )
        );
      }

      return {
        inject: ['slots'],
        apply: function (ctx) {
          try {
            var slots = ctx && ctx.slots;
            if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
            slots.inject('settings.section', function () {
              return slots.register(
                { name: 'settings.section', id: 'spinner-settings', order: 27, label: 'dsh-spinner' },
                SpinnerSettings
              );
            });
            slots.inject('conversation.view', function () {
              return slots.register(
                { name: 'conversation.view', id: 'spinner-canvas', order: 25, label: function () { return '画布'; } },
                SpinnerCanvas
              );
            });
          } catch (error) {
            try { if (typeof console !== 'undefined' && console.warn) console.warn('[dsh-spinner] settings UI registration failed:', error); } catch (e) { /* ignore */ }
          }
        }
      };
    }
  });
})();
