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
        canvasLayout: '/api/spinner/canvas-layout',
        canvasEdit: '/api/spinner/canvas-edit',
        canvasBends: '/api/spinner/canvas-bends'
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
        ['repair-review-merge', '修复-评审-合并'],
        ['research-brief', '研究简报']
      ];
      var CANVAS_CAT_LABEL = { atom: '步骤', input: '输入', output: '输出', branch: '分支', join: '汇合', human: '人工', loop: '循环' };
      var CANVAS_CAT_ORDER = ['atom', 'input', 'output', 'branch', 'join', 'human', 'loop'];
      var CANVAS_WIRE_ORDER = ['string', 'boolean', 'number', 'array', 'object', 'any', 'control', 'loop'];

      // 浏览器端画布几何（与 packages/forge-canvas/geometry.js 同算法的内联拷贝：四向引脚、矢量形状、正交避障路由）。
      // 拖动节点时需要用本地坐标实时重算边，不能每次拖动都请求 Host；故此处内联一份无导出纯函数。
      var CV_STUB = 48;
      var CV_PAD = 10;
      var CV_BEND_COST = 26;
      var CV_DIR_VEC = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
      var CV_SIDE_DIR = { right: 0, left: 1, bottom: 2, top: 3 };
      function cvRound2(v) { return Math.round(v * 100) / 100; }
      function cvOppositeDir(d) { return d === 0 ? 1 : d === 1 ? 0 : d === 2 ? 3 : 2; }
      function cvRoundedRectPath(w, h, radius) {
        var r = Math.max(0, Math.min(radius, w / 2, h / 2));
        return 'M ' + r + ' 0 H ' + (w - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + w + ' ' + r + ' V ' + (h - r) + ' A ' + r + ' ' + r + ' 0 0 1 ' + (w - r) + ' ' + h + ' H ' + r + ' A ' + r + ' ' + r + ' 0 0 1 0 ' + (h - r) + ' V ' + r + ' A ' + r + ' ' + r + ' 0 0 1 ' + r + ' 0 Z';
      }
      function cvChamferPath(w, h, c) {
        return 'M ' + c + ' 0 H ' + (w - c) + ' L ' + w + ' ' + c + ' V ' + (h - c) + ' L ' + (w - c) + ' ' + h + ' H ' + c + ' L 0 ' + (h - c) + ' V ' + c + ' Z';
      }
      function cvShapePath(shape, w, h) {
        if (shape === 'pill') return cvRoundedRectPath(w, h, h / 2);
        if (shape === 'octagon') return cvChamferPath(w, h, 24);
        if (shape === 'hex') return 'M 34 0 H ' + (w - 34) + ' L ' + w + ' ' + (h / 2) + ' L ' + (w - 34) + ' ' + h + ' H 34 L 0 ' + (h / 2) + ' Z';
        if (shape === 'circle' || shape === 'ring') {
          var rx = w / 2, ry = h / 2;
          return 'M ' + rx + ' 0 A ' + rx + ' ' + ry + ' 0 1 1 ' + rx + ' ' + h + ' A ' + rx + ' ' + ry + ' 0 1 1 ' + rx + ' 0 Z';
        }
        return cvChamferPath(w, h, 16);
      }
      function cvPinAnchor(shape, w, h, side, t) {
        var u = Math.max(0, Math.min(1, t));
        if (shape === 'circle' || shape === 'ring') {
          var base = side === 'top' ? -Math.PI / 2 : side === 'right' ? 0 : side === 'bottom' ? Math.PI / 2 : Math.PI;
          var angle = base + (u - 0.5) * 1.2;
          return { x: cvRound2(w / 2 + (w / 2) * Math.cos(angle)), y: cvRound2(h / 2 + (h / 2) * Math.sin(angle)) };
        }
        if (shape === 'pill') {
          var r = h / 2;
          if (side === 'left' || side === 'right') {
            var a2 = (side === 'left' ? Math.PI : 0) + (u - 0.5) * 1.15;
            return { x: cvRound2(w / 2 + (w / 2) * Math.cos(a2)), y: cvRound2(h / 2 + (h / 2) * Math.sin(a2)) };
          }
          return { x: cvRound2(r + (w - 2 * r) * u), y: side === 'top' ? 0 : h };
        }
        if (shape === 'hex') {
          var rr = 34;
          if (side === 'top' || side === 'bottom') return { x: cvRound2(rr + (w - 2 * rr) * u), y: side === 'top' ? 0 : h };
          var y = h * (0.10 + 0.80 * u);
          var inset = rr * (1 - Math.abs((2 * y) / h - 1));
          return { x: cvRound2(side === 'left' ? inset : w - inset), y: cvRound2(y) };
        }
        var c = shape === 'octagon' ? 24 : 16;
        if (side === 'left' || side === 'right') return { x: side === 'left' ? 0 : w, y: cvRound2(c + (h - 2 * c) * u) };
        return { x: cvRound2(c + (w - 2 * c) * u), y: side === 'top' ? 0 : h };
      }
      function cvUniqSorted(arr) {
        var a = arr.filter(function (v) { return typeof v === 'number' && isFinite(v); }).sort(function (x, y) { return x - y; });
        var out = [];
        for (var i = 0; i < a.length; i += 1) {
          if (out.length === 0 || Math.abs(out[out.length - 1] - a[i]) > 0.01) out.push(Math.round(a[i] * 100) / 100);
        }
        return out;
      }
      function cvIndexOfClose(arr, value) {
        var lo = 0, hi = arr.length - 1;
        while (lo <= hi) {
          var mid = (lo + hi) >> 1;
          var v = arr[mid];
          if (Math.abs(v - value) <= 0.02) return mid;
          if (v < value) lo = mid + 1; else hi = mid - 1;
        }
        return -1;
      }
      function cvSimplify(points) {
        var dedup = [];
        for (var i = 0; i < points.length; i += 1) {
          var p = points[i], last = dedup[dedup.length - 1];
          if (!last || Math.abs(last.x - p.x) > 0.001 || Math.abs(last.y - p.y) > 0.001) dedup.push({ x: p.x, y: p.y });
        }
        var out = [];
        for (var j = 0; j < dedup.length; j += 1) {
          var q = dedup[j];
          while (out.length >= 2) {
            var a = out[out.length - 2], b = out[out.length - 1];
            var collinear = (Math.abs(a.x - b.x) < 0.001 && Math.abs(b.x - q.x) < 0.001) || (Math.abs(a.y - b.y) < 0.001 && Math.abs(b.y - q.y) < 0.001);
            if (!collinear) break;
            out.pop();
          }
          out.push(q);
        }
        return out;
      }
      function cvFallbackRoute(p1, p2, s1, s2) {
        var points = cvSimplify([p1, s1, { x: s1.x, y: s2.y }, s2, p2]);
        var length = 0;
        for (var i = 1; i < points.length; i += 1) length += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
        return { points: points, length: cvRound2(length) };
      }
      function cvChooseLabelPoint(points, variant) {
        var segs = [];
        for (var i = 1; i < points.length; i += 1) segs.push({ i: i, a: points[i - 1], b: points[i], len: Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y) });
        if (segs.length === 0) return { x: points[0].x, y: points[0].y };
        var chosen = null;
        if (variant === 'branch') {
          for (var j = 0; j < segs.length; j += 1) { if (segs[j].i > 1 && segs[j].len >= 44) { chosen = segs[j]; break; } }
        }
        if (!chosen) chosen = segs.reduce(function (best, s) { return s.len > best.len ? s : best; }, segs[0]);
        return { x: cvRound2((chosen.a.x + chosen.b.x) / 2), y: cvRound2((chosen.a.y + chosen.b.y) / 2) };
      }
      function cvRouteOne(ctx, p1, p2, s1, s2, d0, dGoal) {
        var xs = ctx.xs, ys = ctx.ys, W = ctx.W, H = ctx.H;
        var six = cvIndexOfClose(xs, s1.x), siy = cvIndexOfClose(ys, s1.y), gix = cvIndexOfClose(xs, s2.x), giy = cvIndexOfClose(ys, s2.y);
        if (six < 0 || siy < 0 || gix < 0 || giy < 0) return cvFallbackRoute(p1, p2, s1, s2);
        var startState = (siy * W + six) * 4 + d0;
        var goalState = (giy * W + gix) * 4 + dGoal;
        var total = W * H * 4;
        var dist = new Float64Array(total);
        for (var z = 0; z < total; z += 1) dist[z] = Infinity;
        var prev = new Int32Array(total); prev.fill(-1);
        var heap = [];
        function push(cost, state) {
          heap.push([cost, state]);
          var i = heap.length - 1;
          while (i > 0) {
            var p = (i - 1) >> 1;
            if ((heap[i][0] - heap[p][0]) || (heap[i][1] - heap[p][1]) >= 0) break;
            var tmp = heap[i]; heap[i] = heap[p]; heap[p] = tmp; i = p;
          }
        }
        function pop() {
          var top = heap[0], last = heap.pop();
          if (heap.length > 0) {
            heap[0] = last;
            var i = 0;
            for (;;) {
              var l = i * 2 + 1, r = l + 1, m = i;
              if (l < heap.length && ((heap[l][0] - heap[m][0]) || (heap[l][1] - heap[m][1])) < 0) m = l;
              if (r < heap.length && ((heap[r][0] - heap[m][0]) || (heap[r][1] - heap[m][1])) < 0) m = r;
              if (m === i) break;
              var tmp = heap[i]; heap[i] = heap[m]; heap[m] = tmp; i = m;
            }
          }
          return top;
        }
        dist[startState] = 0;
        push(0, startState);
        var found = false;
        while (heap.length > 0) {
          var top = pop(), cost = top[0], state = top[1];
          if (cost !== dist[state]) continue;
          if (state === goalState) { found = true; break; }
          var dir = state & 3;
          var cell = state >> 2;
          var iy = Math.floor(cell / W), ix = cell - iy * W;
          for (var nd = 0; nd < 4; nd += 1) {
            if (nd === cvOppositeDir(dir)) continue;
            var v = CV_DIR_VEC[nd], nx = ix + v.dx, ny = iy + v.dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            if (ctx.blockedPoint[ny * W + nx]) continue;
            var blocked;
            if (nd === 0) blocked = ctx.hBlocked[iy * W + ix];
            else if (nd === 1) blocked = ctx.hBlocked[iy * W + (ix - 1)];
            else if (nd === 2) blocked = ctx.vBlocked[iy * W + ix];
            else blocked = ctx.vBlocked[(iy - 1) * W + ix];
            if (blocked) continue;
            var length = Math.abs(xs[nx] - xs[ix]) + Math.abs(ys[ny] - ys[iy]);
            var nc = cost + length + (nd === dir ? 0 : CV_BEND_COST);
            var nextState = (ny * W + nx) * 4 + nd;
            if (nc < dist[nextState] - 1e-9) { dist[nextState] = nc; prev[nextState] = state; push(nc, nextState); }
          }
        }
        if (!found) return cvFallbackRoute(p1, p2, s1, s2);
        var states = [];
        for (var s = goalState; s !== -1; s = prev[s]) { states.push(s); if (s === startState) break; }
        states.reverse();
        var points = [{ x: p1.x, y: p1.y }];
        for (var k = 0; k < states.length; k += 1) {
          var cell2 = states[k] >> 2, iy2 = Math.floor(cell2 / W), ix2 = cell2 - iy2 * W;
          points.push({ x: xs[ix2], y: ys[iy2] });
        }
        points.push({ x: p2.x, y: p2.y });
        var simple = cvSimplify(points);
        var totalLen = 0;
        for (var q = 1; q < simple.length; q += 1) totalLen += Math.abs(simple[q].x - simple[q - 1].x) + Math.abs(simple[q].y - simple[q - 1].y);
        return { points: simple, length: cvRound2(totalLen) };
      }
      function cvRouteAllEdges(nodes, edges) {
        var byId = {};
        nodes.forEach(function (n) { byId[n.id] = n; });
        var bounds = nodes.length ? {
          minX: Math.min.apply(null, nodes.map(function (n) { return n.x; })),
          maxX: Math.max.apply(null, nodes.map(function (n) { return n.x + n.width; })),
          minY: Math.min.apply(null, nodes.map(function (n) { return n.y; })),
          maxY: Math.max.apply(null, nodes.map(function (n) { return n.y + n.height; }))
        } : { minX: 0, maxX: 200, minY: 0, maxY: 100 };
        var obstacles = nodes.map(function (n) { return { l: n.x - CV_PAD, r: n.x + n.width + CV_PAD, t: n.y - CV_PAD, b: n.y + n.height + CV_PAD }; });
        var xsRaw = [bounds.minX - 52, bounds.maxX + 52], ysRaw = [bounds.minY - 48, bounds.maxY + 48];
        nodes.forEach(function (n) {
          xsRaw.push(n.x - 18, n.x - 10 - CV_STUB / 2, n.x + n.width + 18, n.x + n.width + 10 + CV_STUB / 2);
          ysRaw.push(n.y - 18, n.y - 10 - CV_STUB / 2, n.y + n.height + 18, n.y + n.height + 10 + CV_STUB / 2);
          (n.pins || []).forEach(function (p) {
            xsRaw.push(n.x + p.x + p.nx * CV_STUB);
            ysRaw.push(n.y + p.y + p.ny * CV_STUB);
          });
        });
        for (var li = 0; li <= 3; li += 1) ysRaw.push(bounds.maxY + 44 + li * 24);
        for (var li2 = 0; li2 <= 2; li2 += 1) ysRaw.push(bounds.minY - 44 - li2 * 24);
        var nodeXs = cvUniqSorted(nodes.flatMap(function (n) { return [n.x + n.width + 18, n.x - 18]; }));
        for (var xi = 0; xi + 1 < nodeXs.length; xi += 1) { if (nodeXs[xi + 1] - nodeXs[xi] > 24) xsRaw.push((nodeXs[xi] + nodeXs[xi + 1]) / 2); }
        var nodeYs = cvUniqSorted(nodes.flatMap(function (n) { return [n.y - 18, n.y + n.height + 18]; }));
        for (var yi = 0; yi + 1 < nodeYs.length; yi += 1) { if (nodeYs[yi + 1] - nodeYs[yi] > 20) ysRaw.push((nodeYs[yi] + nodeYs[yi + 1]) / 2); }
        var xs = cvUniqSorted(xsRaw), ys = cvUniqSorted(ysRaw), W = xs.length, H = ys.length;
        var blockedPoint = new Uint8Array(W * H), hBlocked = new Uint8Array(W * H), vBlocked = new Uint8Array(W * H);
        for (var iy = 0; iy < H; iy += 1) {
          for (var ix = 0; ix < W; ix += 1) {
            for (var oi = 0; oi < obstacles.length; oi += 1) {
              var o = obstacles[oi];
              if (xs[ix] > o.l && xs[ix] < o.r && ys[iy] > o.t && ys[iy] < o.b) { blockedPoint[iy * W + ix] = 1; break; }
            }
          }
        }
        for (var iy2 = 0; iy2 < H; iy2 += 1) {
          for (var ix2 = 0; ix2 + 1 < W; ix2 += 1) {
            for (var oh = 0; oh < obstacles.length; oh += 1) {
              var o2 = obstacles[oh];
              if (ys[iy2] > o2.t && ys[iy2] < o2.b && xs[ix2 + 1] > o2.l && xs[ix2] < o2.r) { hBlocked[iy2 * W + ix2] = 1; break; }
            }
          }
        }
        for (var iy3 = 0; iy3 + 1 < H; iy3 += 1) {
          for (var ix3 = 0; ix3 < W; ix3 += 1) {
            for (var ov = 0; ov < obstacles.length; ov += 1) {
              var o3 = obstacles[ov];
              if (xs[ix3] > o3.l && xs[ix3] < o3.r && ys[iy3 + 1] > o3.t && ys[iy3] < o3.b) { vBlocked[iy3 * W + ix3] = 1; break; }
            }
          }
        }
        var ctx = { xs: xs, ys: ys, W: W, H: H, blockedPoint: blockedPoint, hBlocked: hBlocked, vBlocked: vBlocked };
        var out = {};
        edges.forEach(function (edge) {
          var fn = byId[edge.from.node], tn = byId[edge.to.node];
          if (!fn || !tn) return;
          var fp = null, tp = null;
          (fn.outputs || []).forEach(function (p) { if (p.name === edge.from.port) fp = p; });
          (tn.inputs || []).forEach(function (p) { if (p.name === edge.to.port) tp = p; });
          if (!fp || !tp) return;
          var p1 = { x: fn.x + fp.x, y: fn.y + fp.y }, p2 = { x: tn.x + tp.x, y: tn.y + tp.y };
          var s1 = { x: p1.x + fp.nx * CV_STUB, y: p1.y + fp.ny * CV_STUB }, s2 = { x: p2.x + tp.nx * CV_STUB, y: p2.y + tp.ny * CV_STUB };
          var route = cvRouteOne(ctx, p1, p2, s1, s2, CV_SIDE_DIR[fp.side] || 0, cvOppositeDir(CV_SIDE_DIR[tp.side] === undefined ? 1 : CV_SIDE_DIR[tp.side]));
          if (!route) return;
          var labelPoint = (edge.variant === 'branch' || edge.variant === 'loop') ? cvChooseLabelPoint(route.points, edge.variant) : null;
          out[edge.id] = { points: route.points, length: route.length, labelPoint: labelPoint };
        });
        return out;
      }
      function cvRoundedOrthoPath(points, radius) {
        if (!points || points.length === 0) return '';
        if (points.length === 1) return 'M ' + points[0].x + ' ' + points[0].y;
        var r0 = radius || 8;
        var d = 'M ' + points[0].x + ' ' + points[0].y;
        for (var i = 1; i < points.length - 1; i += 1) {
          var prev = points[i - 1], cur = points[i], next = points[i + 1];
          var v1x = cur.x - prev.x, v1y = cur.y - prev.y, v2x = next.x - cur.x, v2y = next.y - cur.y;
          var len1 = Math.abs(v1x) + Math.abs(v1y), len2 = Math.abs(v2x) + Math.abs(v2y);
          var r = Math.min(r0, len1 / 2, len2 / 2);
          if (r <= 0.5) { d += ' L ' + cur.x + ' ' + cur.y; continue; }
          // 引脚 y 可能有 1e-15 级浮点残差：按「几乎为 0」判方向，否则转角端点会偏到错误一侧（先越角再折回的怪曲线）。
          var EPS = 1e-6;
          var a = { x: cur.x - (Math.abs(v1x) < EPS ? 0 : (v1x > 0 ? 1 : -1) * r), y: cur.y - (Math.abs(v1y) < EPS ? 0 : (v1y > 0 ? 1 : -1) * r) };
          var b = { x: cur.x + (Math.abs(v2x) < EPS ? 0 : (v2x > 0 ? 1 : -1) * r), y: cur.y + (Math.abs(v2y) < EPS ? 0 : (v2y > 0 ? 1 : -1) * r) };
          d += ' L ' + a.x + ' ' + a.y + ' Q ' + cur.x + ' ' + cur.y + ' ' + b.x + ' ' + b.y;
        }
        var last = points[points.length - 1];
        d += ' L ' + last.x + ' ' + last.y;
        return d;
      }

      // 手动转折点（白点）路径：任意角度的直段 + 转角二次曲线（一个转折点只连接前后两条直段）。
      function cvCurvedPolyline(points, radius) {
        if (!points || points.length === 0) return '';
        if (points.length === 1) return 'M ' + points[0].x + ' ' + points[0].y;
        var r0 = radius || 10;
        var d = 'M ' + points[0].x + ' ' + points[0].y;
        for (var i = 1; i < points.length - 1; i += 1) {
          var prev = points[i - 1], cur = points[i], next = points[i + 1];
          var v1x = cur.x - prev.x, v1y = cur.y - prev.y, v2x = next.x - cur.x, v2y = next.y - cur.y;
          var len1 = Math.sqrt(v1x * v1x + v1y * v1y), len2 = Math.sqrt(v2x * v2x + v2y * v2y);
          if (len1 < 0.01 || len2 < 0.01) { d += ' L ' + cur.x + ' ' + cur.y; continue; }
          var r = Math.min(r0, len1 * 0.35, len2 * 0.35);
          var p1x = cur.x - (v1x / len1) * r, p1y = cur.y - (v1y / len1) * r;
          var p2x = cur.x + (v2x / len2) * r, p2y = cur.y + (v2y / len2) * r;
          d += ' L ' + p1x + ' ' + p1y + ' Q ' + cur.x + ' ' + cur.y + ' ' + p2x + ' ' + p2y;
        }
        var last = points[points.length - 1];
        d += ' L ' + last.x + ' ' + last.y;
        return d;
      }

      function cvDistanceToSegment(px, py, a, b) {
        var vx = b.x - a.x, vy = b.y - a.y;
        var l2 = vx * vx + vy * vy;
        if (l2 < 1e-9) return Math.hypot(px - a.x, py - a.y);
        var t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / l2));
        return Math.hypot(px - (a.x + t * vx), py - (a.y + t * vy));
      }

      var CANVAS_CSS = [
        '.sp-cv-bend{cursor:grab;}',
        '.sp-cv-bend-dot{fill:#ffffff;stroke:#64748b;stroke-width:1.6;pointer-events:none;}',
        '.sp-cv-root{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5;background:var(--dsw-alias-bg-base,#f8fafc);}',
        '.sp-cv-root *{box-sizing:border-box;}',
        '.sp-cv-header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);}',
        '.sp-cv-title{margin:0;font-size:15px;font-weight:650;display:flex;align-items:center;gap:8px;line-height:1.3;}',
        '.sp-cv-select{width:auto;min-width:168px;padding:4px 8px;font-size:12px;}',
        '.sp-cv-spacer{flex:1 1 auto;}',
        '.sp-cv-body{flex:1 1 auto;display:flex;min-height:0;min-width:0;position:relative;}',
        '.sp-cv-viewport{position:relative;flex:1 1 auto;min-width:0;overflow:hidden;background-color:var(--dsw-alias-bg-base,#f8fafc);background-image:radial-gradient(circle,rgba(127,127,127,.16) 1px,transparent 1.2px);background-size:22px 22px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;}',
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
        '.sp-cv-port-col .it{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;align-items:center;gap:4px;}',
        '.sp-cv-port-dot{display:inline-block;width:7px;height:7px;border-radius:50%;flex:0 0 auto;}',
        '.sp-cv-errline{display:flex;gap:6px;align-items:flex-start;border-radius:8px;padding:6px 8px;font-size:11.5px;background:rgba(185,28,28,.07);color:var(--dsw-alias-state-error-primary,#b91c1c);border:1px solid rgba(185,28,28,.22);cursor:pointer;text-align:left;width:100%;font-family:inherit;line-height:1.45;}',
        '.sp-cv-errline.warn{background:rgba(180,83,9,.08);color:#b45309;border-color:rgba(180,83,9,.25);}',
        '.sp-cv-raw{max-height:220px;font-size:11px;}',
        '.sp-cv-node{cursor:grab;}',
        '.sp-cv-node-bg{fill:var(--dsw-alias-bg-layer-1,#ffffff);stroke:var(--sp-cat,#64748b);stroke-width:1.6;filter:drop-shadow(0 1px 2px rgba(0,0,0,.12));transition:stroke-width .1s,opacity .12s;}',
        '.sp-cv-node:hover .sp-cv-node-bg{stroke-width:2.4;}',
        '.sp-cv-node.selected .sp-cv-node-bg{stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:2.8;}',
        '.sp-cv-node.has-error .sp-cv-node-bg{stroke:var(--dsw-alias-state-error-primary,#b91c1c);stroke-width:2.2;}',
        '.sp-cv-node.dim{opacity:.18;}',
        '.sp-cv-node-title{font-size:12px;font-weight:650;fill:var(--dsw-alias-label-primary,#111827);}',
        '.sp-cv-node-title.on-dark{fill:#ffffff;}',
        '.sp-cv-node-sub{font-size:9.2px;fill:var(--dsw-alias-label-secondary,#64748b);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
        '.sp-cv-node-sub.on-dark{fill:rgba(255,255,255,.85);}',
        '.sp-cv-node-badge{font-size:8.6px;fill:var(--dsw-alias-label-secondary,#64748b);}',
        '.sp-cv-node-badge.on-dark{fill:rgba(255,255,255,.85);}',
        '.sp-cv-node-err{font-size:9.5px;fill:var(--dsw-alias-state-error-primary,#b91c1c);font-weight:650;}',
        '.sp-cv-pin{stroke:var(--dsw-alias-bg-layer-1,#ffffff);stroke-width:1.3;}',
        '.sp-cv-pin.out{stroke-width:1.1;}',
        '.sp-cv-edge{fill:none;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;opacity:.92;transition:opacity .12s;}',
        '.sp-cv-edge.dim{opacity:.1;}',
        '.sp-cv-edge.selected{stroke:var(--dsw-alias-brand-primary,#2563eb) !important;stroke-width:3 !important;stroke-dasharray:none !important;opacity:1;filter:drop-shadow(0 0 3px rgba(37,99,235,.55));}',
        '.sp-cv-edge.focus{opacity:1;}',
        '.sp-cv-edge-hit{fill:none;stroke:transparent;stroke-width:16;pointer-events:stroke;cursor:pointer;}',
        '.sp-cv-edge-label-bg{fill:var(--dsw-alias-bg-layer-1,#ffffff);stroke:var(--dsw-alias-border-l1,#d1d5db);stroke-width:1;opacity:.96;}',
        '.sp-cv-edge-label{font-size:9.5px;fill:var(--dsw-alias-label-primary,#334155);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-weight:600;}',
        '.sp-cv-edge-label-group.dim{opacity:.1;}',
        '.sp-cv-colband{fill:rgba(127,127,127,.035);}',
        '.sp-cv-colband.alt{fill:rgba(127,127,127,.065);}',
        '.sp-cv-collabel{font-size:10px;fill:var(--dsw-alias-label-secondary,#94a3b8);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.5px;}',
        '.sp-cv-colguide{stroke:var(--dsw-alias-border-l1,#e5e7eb);stroke-width:1;stroke-dasharray:3 5;opacity:.55;}',
        '.sp-cv-cat-atom{--sp-cat:#64748b;} .sp-cv-cat-input{--sp-cat:#0284c7;} .sp-cv-cat-output{--sp-cat:#0f766e;} .sp-cv-cat-branch{--sp-cat:#d97706;} .sp-cv-cat-join{--sp-cat:#7c3aed;} .sp-cv-cat-human{--sp-cat:#db2777;} .sp-cv-cat-loop{--sp-cat:#ea580c;}',
        '.sp-cv-legend{position:absolute;left:12px;bottom:12px;display:flex;gap:4px 6px;flex-wrap:wrap;align-items:center;max-width:calc(100% - 230px);padding:5px 8px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);opacity:.96;font-size:10.5px;color:var(--dsw-alias-label-secondary,#64748b);z-index:2;}',
        '.sp-cv-leg-btn{display:inline-flex;align-items:center;gap:4px;padding:1px 5px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#64748b);cursor:pointer;font-size:10.5px;font-family:inherit;}',
        '.sp-cv-leg-btn:hover{background:var(--dsw-alias-bg-layer-2,#f1f5f9);}',
        '.sp-cv-leg-btn.on{border-color:var(--dsw-alias-brand-primary,#2563eb);color:var(--dsw-alias-brand-primary,#2563eb);font-weight:650;}',
        '.sp-cv-leg-line{display:inline-block;width:18px;height:0;border-top:2.5px solid #64748b;}',
        '.sp-cv-zoom{position:absolute;right:12px;top:12px;display:flex;gap:4px;align-items:center;padding:4px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);box-shadow:0 2px 8px rgba(0,0,0,.12);z-index:3;}',
        '.sp-cv-zoom .sp-btn{padding:2px 8px;font-size:11px;}',
        '.sp-cv-zoom-val{font-size:11px;min-width:38px;text-align:center;color:var(--dsw-alias-label-secondary,#64748b);font-variant-numeric:tabular-nums;}',
        '.sp-cv-minimap{position:absolute;right:12px;top:56px;width:176px;height:108px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);box-shadow:0 2px 8px rgba(0,0,0,.1);z-index:2;opacity:.95;overflow:hidden;cursor:pointer;padding:4px;}',
        '.sp-cv-minimap svg{display:block;width:100%;height:100%;}',
        '.sp-cv-mini-node{fill:var(--sp-cat,#64748b);opacity:.75;}',
        '.sp-cv-mini-view{fill:rgba(37,99,235,.08);stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:1.5;vector-effect:non-scaling-stroke;}',
        '.sp-cv-mini-title{position:absolute;left:8px;top:4px;font-size:9px;color:var(--dsw-alias-label-secondary,#94a3b8);pointer-events:none;}',
        '.sp-cv-hint{font-size:11px;color:var(--dsw-alias-label-secondary,#64748b);margin:0;}',
        '.sp-cv-chiprow{display:flex;gap:6px;flex-wrap:wrap;align-items:center;}',
        '.sp-cv-statgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;font-size:12px;}',
        '.sp-cv-statgrid .cell{border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-radius:8px;padding:5px 8px;background:var(--dsw-alias-bg-layer-2,#f9fafb);min-width:0;}',
        '.sp-cv-statgrid .n{font-weight:650;font-size:14px;}',
        '.sp-cv-statgrid .k{font-size:10.5px;color:var(--dsw-alias-label-secondary,#6b7280);}',
        '.sp-cv-active{border-color:var(--dsw-alias-brand-primary,#2563eb) !important;color:var(--dsw-alias-brand-primary,#2563eb) !important;font-weight:650;}',
        '.sp-cv-pin{pointer-events:none;}',
        '.sp-cv-pin-hit{fill:transparent;stroke:transparent;pointer-events:all;cursor:crosshair;}',
        '.sp-cv-pin-ring{fill:none;stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:2;pointer-events:none;}',
        '.sp-cv-pin-cand{fill:rgba(37,99,235,.12);stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:1.2;stroke-dasharray:3 2;pointer-events:none;}',
        '.sp-cv-wire-preview{fill:none;stroke:var(--dsw-alias-brand-primary,#2563eb);stroke-width:2;stroke-dasharray:6 4;stroke-linecap:round;stroke-linejoin:round;pointer-events:none;}',
        '.sp-cv-edit-hint{position:absolute;left:12px;top:12px;max-width:calc(100% - 230px);padding:5px 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);background:var(--dsw-alias-bg-layer-1,#ffffff);box-shadow:0 2px 6px rgba(0,0,0,.08);font-size:11px;color:var(--dsw-alias-label-secondary,#475569);z-index:2;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
        '.sp-cv-del-btn{border:1px solid rgba(185,28,28,.35) !important;color:var(--dsw-alias-state-error-primary,#b91c1c) !important;background:rgba(185,28,28,.06) !important;}',
        '.sp-cv-side-tab{position:absolute;right:0;top:50%;transform:translateY(-50%);z-index:4;writing-mode:vertical-rl;letter-spacing:2px;padding:10px 5px;border:1px solid var(--dsw-alias-border-l1,#e5e7eb);border-right:none;border-radius:10px 0 0 10px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-secondary,#475569);font-size:11px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.1);opacity:.85;}',
        '.sp-cv-side-tab:hover{opacity:1;color:var(--dsw-alias-label-primary,#111);}',
        '.sp-cv-side-tab.is-open{opacity:.72;background:var(--dsw-alias-bg-layer-2,#f3f4f6);}',
        '.sp-cv-inspector.has-side-tab{padding-right:34px;}',
        '[data-conversation-scroll][data-sp-surface] > [data-composer-seat]:not(:has([data-approval-key],[data-plan-review-key])),[data-conversation-scroll][data-sp-surface] ~ [data-width-handle]{display:none !important;}'
      ].join('\n');

      function canvasTruncate(text, max) {
        var s = String(text === undefined || text === null ? '' : text);
        if (max <= 0) return '';
        return s.length > max ? s.slice(0, max - 1) + '…' : s;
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
        var hoverState = useState(null);
        var hover = hoverState[0], setHover = hoverState[1];
        var viewState = useState({ x: 24, y: 24, k: 1 });
        var view = viewState[0], setView = viewState[1];
        var positionsState = useState({});
        var positions = positionsState[0], setPositions = positionsState[1];
        var noteState = useState('');
        var note = noteState[0], setNote = noteState[1];
        var panningState = useState(false);
        var panning = panningState[0], setPanning = panningState[1];
        var filterState = useState(null);
        var wireFilter = filterState[0], setWireFilter = filterState[1];
        var miniCollapsedState = useState(false);
        var miniCollapsed = miniCollapsedState[0], setMiniCollapsed = miniCollapsedState[1];
        var inspectorCollapsedState = useState(false);
        var inspectorCollapsed = inspectorCollapsedState[0], setInspectorCollapsed = inspectorCollapsedState[1];
        var rootRef = useRef(null);
        var editingState = useState(false);
        var editing = editingState[0], setEditing = editingState[1];
        var draftMetaState = useState(null);
        var draftMeta = draftMetaState[0], setDraftMeta = draftMetaState[1];
        var wireDraftState = useState(null);
        var wireDraft = wireDraftState[0], setWireDraft = wireDraftState[1];
        var historyState = useState(0);
        var historyVer = historyState[0], setHistoryVer = historyState[1];
        var vpRef = useRef(null);
        var positionsRef = useRef({});
        var dragRef = useRef(null);
        var panRef = useRef(null);
        var bendDragRef = useRef(null);
        var bendSavedRef = useRef({});
        var bendsState = useState({});
        var bends = bendsState[0], setBends = bendsState[1];
        var requestSeq = useRef(0);
        var undoRef = useRef([]);
        var redoRef = useRef([]);
        var wireRef = useRef(null);
        var wirePendingRef = useRef(null);
        var editBusyRef = useRef(false);

        function startView(model) {
          var b = model && model.bounds ? model.bounds : { minX: 0, minY: 0 };
          return { x: Math.round(24 - b.minX), y: Math.round(24 - b.minY), k: 1 };
        }
        function fitCanvas(model, overrides) {
          var vp = vpRef.current;
          if (!vp || !model || !model.nodes || model.nodes.length === 0) return;
          var w = vp.clientWidth || 900;
          var h = vp.clientHeight || 620;
          var b = model.bounds || { minX: 0, minY: 0, width: 800, height: 400 };
          // bounds 已含路由/循环 lane；拖动后用节点实际范围兜底。
          var k = Math.min(w / (b.width + 20), h / (b.height + 20), 1);
          k = Math.max(0.2, Math.min(2, Math.round(k * 100) / 100));
          var x = (w - b.width * k) / 2 - b.minX * k;
          var y = (h - b.height * k) / 2 - b.minY * k;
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
            setHover(null);
            setWireFilter(null);
            setEditing(false);
            setWireDraft(null);
            wireRef.current = null;
            wirePendingRef.current = null;
            undoRef.current = [];
            redoRef.current = [];
            setHistoryVer(function (v) { return v + 1; });
            setDraftMeta(res.draftMeta || null);
            setCanvas(res.canvas);
            bendSavedRef.current = res.bends || {};
            setBends(res.bends || {});
            bendDragRef.current = null;
            setLoading(false);
            setView(startView(res.canvas));
          }, function (e) {
            if (seq !== requestSeq.current) return;
            setLoading(false);
            setError(errText(e));
          });
        }, []);

        useEffect(function () { loadCanvas(templateId); }, [templateId, loadCanvas]);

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
              var k2 = Math.max(0.2, Math.min(2.5, v.k * factor));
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
            var k = Math.max(0.2, Math.min(2.5, v.k * factor));
            var wx = (w / 2 - v.x) / v.k;
            var wy = (h / 2 - v.y) / v.k;
            return { x: w / 2 - wx * k, y: h / 2 - wy * k, k: k };
          });
        }
        function zoomTo(k) {
          var vp = vpRef.current;
          var w = vp ? vp.clientWidth : 800;
          var h = vp ? vp.clientHeight : 600;
          setView(function (v) {
            var k2 = Math.max(0.2, Math.min(2.5, k));
            var wx = (w / 2 - v.x) / v.k;
            var wy = (h / 2 - v.y) / v.k;
            return { x: w / 2 - wx * k2, y: h / 2 - wy * k2, k: k2 };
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
        // ---------------- 手动转折点（白点）：仅用户添加的转角可见；系统自动转角始终由路由实时计算、不落盘、不显示白点 ----------------
        function manualPointsOf(edgeId) {
          var b = bendSavedRef.current || {};
          return Array.isArray(b[edgeId]) ? b[edgeId] : [];
        }
        function persistEdgeBends(edgeId, pts) {
          var before = bendSavedRef.current || {};
          var next = {};
          var old = bendSavedRef.current || {};
          Object.keys(old).forEach(function (k) { next[k] = old[k]; });
          if (pts && pts.length) next[edgeId] = pts; else delete next[edgeId];
          bendSavedRef.current = next;
          setBends(next);
          var op = pts && pts.length
            ? { template: templateId, op: 'set', edgeId: edgeId, points: pts }
            : { template: templateId, op: 'remove', edgeId: edgeId };
          api(API.canvasBends, op).then(function (res) {
            if (res && res.bends) { bendSavedRef.current = res.bends; setBends(res.bends); }
            setNote(pts && pts.length ? '转折点已保存（仅走线，不改 IR）' : '转折点已删除');
          }, function (e) {
            // 保存失败不保留「幽灵白点」：回滚到上次已确认状态，否则用户会看到无法落盘的怪曲线。
            bendSavedRef.current = before;
            setBends(before);
            setNote('转折点保存失败（已回滚）：' + errText(e));
          });
        }
        function addManualBend(ev, edge) {
          if (!editing || editBusyRef.current || !canvas) return;
          var w = clientToWorld(ev);
          var cur = manualPointsOf(edge.id);
          var r = routeOf(edge);
          var pts = r && r.points ? r.points : [];
          var best = 0, bestD = Infinity;
          for (var i = 0; i < pts.length - 1; i += 1) {
            var d = cvDistanceToSegment(w.x, w.y, pts[i], pts[i + 1]);
            if (d < bestD) { bestD = d; best = i; }
          }
          var insertAt = Math.max(0, Math.min(cur.length, best));
          var next = cur.slice();
          next.splice(insertAt, 0, { x: Math.round(w.x * 100) / 100, y: Math.round(w.y * 100) / 100 });
          persistEdgeBends(edge.id, next);
        }
        function removeManualBend(edgeId, index) {
          var cur = manualPointsOf(edgeId).slice();
          cur.splice(index, 1);
          persistEdgeBends(edgeId, cur);
        }
        function bendDown(ev, edgeId, index) {
          if (!editing) return;
          ev.stopPropagation();
          if (ev.button !== 0) return;
          try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
          bendDragRef.current = { edgeId: edgeId, index: index, moved: false };
        }
        function bendMoveBend(ev) {
          var bd = bendDragRef.current;
          if (!bd) return;
          ev.stopPropagation();
          var cur = manualPointsOf(bd.edgeId).slice();
          if (!cur[bd.index]) return;
          var w = clientToWorld(ev);
          cur[bd.index] = { x: Math.round(w.x * 100) / 100, y: Math.round(w.y * 100) / 100 };
          var next = {}; var old = bendSavedRef.current || {};
          Object.keys(old).forEach(function (k) { next[k] = old[k]; });
          next[bd.edgeId] = cur;
          bd.moved = true;
          bendSavedRef.current = next;
          setBends(next);
        }
        function bendUp(ev) {
          var bd = bendDragRef.current;
          if (!bd) return;
          bendDragRef.current = null;
          if (bd.moved) persistEdgeBends(bd.edgeId, manualPointsOf(bd.edgeId));
        }

        function resetLayout() {
          api(API.canvasLayout, { template: templateId, clear: true }).then(function () {
            api(API.canvasBends, { template: templateId, op: 'clear' }).then(function () {}, function () {});
            loadCanvas(templateId);
            setNote('已整理：恢复单轴自动分层（手动转折点已清除）');
          }, function (e) {
            setNote('整理失败：' + errText(e));
          });
        }

        // ---------------- P5c：连线编辑（只改草稿；模板文件不动） ----------------
        function snapshotEdges() {
          var out = [];
          if (canvas && Array.isArray(canvas.edges)) {
            canvas.edges.forEach(function (e) { if (e && e.raw) out.push(JSON.parse(JSON.stringify(e.raw))); });
          }
          return out;
        }
        function bumpHistory() { setHistoryVer(function (v) { return v + 1; }); }
        function applyEditResponse(res, okNote, undoSnapshot) {
          if (res && res.canvas) setCanvas(res.canvas);
          if (res && res.draftMeta) setDraftMeta(res.draftMeta);
          if (undoSnapshot) {
            undoRef.current.push(undoSnapshot);
            if (undoRef.current.length > 30) undoRef.current.shift();
            redoRef.current = [];
            bumpHistory();
          }
          setNote(okNote || '草稿已保存（不改模板文件）');
        }
        function runCanvasEdit(op, okNote, undoSnapshot) {
          if (!canvas || editBusyRef.current) return;
          editBusyRef.current = true;
          setNote('正在保存连线草稿…');
          api(API.canvasEdit, { template: templateId, op: op }).then(function (res) {
            editBusyRef.current = false;
            if (!res || res.ok === false) { setNote('编辑失败：' + (res && res.errors && res.errors[0] ? res.errors[0].message : '未知错误')); return; }
            applyEditResponse(res, okNote, undoSnapshot);
            setWireDraft(null);
            wireRef.current = null;
            wirePendingRef.current = null;
          }, function (e) {
            editBusyRef.current = false;
            setNote('编辑失败：' + errText(e));
          });
        }
        function clientToWorld(ev) {
          var vp = vpRef.current;
          var rect = vp ? vp.getBoundingClientRect() : { left: 0, top: 0 };
          return { x: (ev.clientX - rect.left - view.x) / view.k, y: (ev.clientY - rect.top - view.y) / view.k };
        }
        function pinAt(nodeId, port, dir) {
          if (!canvas) return null;
          var n = nodeMap[nodeId];
          if (!n) return null;
          var list = dir === 'out' ? n.outputs : n.inputs;
          for (var i = 0; i < list.length; i += 1) if (list[i].name === port) return { node: nodeId, port: port, dir: dir, x: n.x + list[i].x, y: n.y + list[i].y };
          return null;
        }
        // 选中节点/边 = 深入查看详情：如果侧栏处于折叠态，自动展开（谁家折叠不在深入工程时展开？）。
        function inspectSelection(next) {
          if (next) setInspectorCollapsed(false);
          setSelection(next);
        }
        function anchorFromPin(nodeId, port, dir) {
          var p = pinAt(nodeId, port, dir);
          return p ? { node: p.node, port: p.port, dir: p.dir, x: p.x, y: p.y } : null;
        }
        function candidateTargets(dir) {
          var out = {};
          if (!canvas) return out;
          var want = dir === 'out' ? 'in' : 'out';
          var cur = wirePendingRef.current || (wireRef.current && wireRef.current.anchor);
          if (!cur) return out;
          canvas.nodes.forEach(function (n) {
            if (n.id === cur.node) return;
            (want === 'in' ? n.inputs : n.outputs).forEach(function (p) { out[n.id + '\u0000' + p.name] = true; });
          });
          return out;
        }
        function connectPins(a, b) {
          if (!a || !b || a.dir === b.dir) { setNote('连线需要从输出引脚连到输入引脚'); return; }
          var outPin = a.dir === 'out' ? a : b;
          var inPin = a.dir === 'in' ? a : b;
          if (outPin.node === inPin.node) { setNote('不能把连线连到同一节点'); return; }
          var dup = canvas && canvas.edges.some(function (e) { return e.from.node === outPin.node && e.from.port === outPin.port && e.to.node === inPin.node && e.to.port === inPin.port; });
          if (dup) { setNote('已存在相同连线'); return; }
          var snap = snapshotEdges();
          runCanvasEdit({ type: 'add-edge', from: { node: outPin.node, port: outPin.port }, to: { node: inPin.node, port: inPin.port } },
            '已添加连线 ' + outPin.node + '.' + outPin.port + ' → ' + inPin.node + '.' + inPin.port + '（草稿）', snap);
        }
        function pinClick(ev, node, p) {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          if (!editing || editBusyRef.current) return;
          var anchor = anchorFromPin(node.id, p.name, p.dir);
          if (!anchor) return;
          var pending = wirePendingRef.current;
          if (pending) {
            if (pending.node === anchor.node && pending.port === anchor.port && pending.dir === anchor.dir) {
              wirePendingRef.current = null; setWireDraft(null); setNote('已取消起点选择'); return;
            }
            wirePendingRef.current = null;
            setWireDraft(null);
            connectPins(pending, anchor);
            return;
          }
          wirePendingRef.current = anchor;
          setWireDraft(null);
          setSelection(null);
          setNote('已选起点 ' + anchor.node + '.' + anchor.port + '，点击目标引脚完成连线（点空白取消）');
        }
        function pinDown(ev, node, p) {
          if (!editing) return;
          ev.stopPropagation();
          if (ev.button !== 0) return;
          var anchor = anchorFromPin(node.id, p.name, p.dir);
          if (!anchor) return;
          wireRef.current = { anchor: anchor, sx: ev.clientX, sy: ev.clientY, moved: false };
          setSelection(null);
        }
        function pinMove(ev) {
          var wr = wireRef.current;
          if (!editing || !wr) return;
          if (Math.abs(ev.clientX - wr.sx) + Math.abs(ev.clientY - wr.sy) > 4) wr.moved = true;
          if (!wr.moved) return;
          var w = clientToWorld(ev);
          setWireDraft({ anchor: wr.anchor, x: w.x, y: w.y });
        }
        function pinUp(ev) {
          var wr = wireRef.current;
          if (!wr) return;
          wireRef.current = null;
          if (wr.moved) {
            var el = null;
            try { el = ev.currentTarget.ownerDocument.elementFromPoint(ev.clientX, ev.clientY); } catch (e) { el = null; }
            var hit = el && el.closest ? el.closest('[data-pin-node]') : null;
            setWireDraft(null);
            if (hit) {
              var b = { node: hit.getAttribute('data-pin-node'), port: hit.getAttribute('data-pin-port'), dir: hit.getAttribute('data-pin-dir') };
              connectPins(wr.anchor, b);
            } else setNote('未落在引脚上，连线取消');
          }
        }
        function removeSelectedEdge(edgeId) {
          runCanvasEdit({ type: 'remove-edge', edgeId: edgeId }, '已删除连线 ' + edgeId + '（草稿）', snapshotEdges());
          setSelection(null);
        }
        function doUndo() {
          if (!canvas || editBusyRef.current || undoRef.current.length === 0) return;
          var prev = undoRef.current[undoRef.current.length - 1];
          var current = snapshotEdges();
          editBusyRef.current = true;
          api(API.canvasEdit, { template: templateId, op: { type: 'set-edges', edges: prev } }).then(function (res) {
            editBusyRef.current = false;
            if (!res || res.ok === false) { setNote('撤销失败：' + (res && res.errors && res.errors[0] ? res.errors[0].message : '未知错误')); return; }
            undoRef.current.pop();
            redoRef.current.push(current);
            if (res.canvas) setCanvas(res.canvas);
            if (res.draftMeta) setDraftMeta(res.draftMeta);
            bumpHistory();
            setSelection(null);
            setNote('已撤销');
          }, function (e) { editBusyRef.current = false; setNote('撤销失败：' + errText(e)); });
        }
        function doRedo() {
          if (!canvas || editBusyRef.current || redoRef.current.length === 0) return;
          var next = redoRef.current[redoRef.current.length - 1];
          var current = snapshotEdges();
          editBusyRef.current = true;
          api(API.canvasEdit, { template: templateId, op: { type: 'set-edges', edges: next } }).then(function (res) {
            editBusyRef.current = false;
            if (!res || res.ok === false) { setNote('重做失败：' + (res && res.errors && res.errors[0] ? res.errors[0].message : '未知错误')); return; }
            redoRef.current.pop();
            undoRef.current.push(current);
            if (res.canvas) setCanvas(res.canvas);
            if (res.draftMeta) setDraftMeta(res.draftMeta);
            bumpHistory();
            setSelection(null);
            setNote('已重做');
          }, function (e) { editBusyRef.current = false; setNote('重做失败：' + errText(e)); });
        }
        function resetDraft() {
          if (!canvas || editBusyRef.current) return;
          editBusyRef.current = true;
          api(API.canvasEdit, { template: templateId, op: { type: 'reset' } }).then(function (res) {
            editBusyRef.current = false;
            if (!res || res.ok === false) { setNote('恢复模板失败：' + (res && res.errors && res.errors[0] ? res.errors[0].message : '未知错误')); return; }
            undoRef.current = [];
            redoRef.current = [];
            bumpHistory();
            positionsRef.current = {};
            setPositions({});
            setSelection(null);
            setWireDraft(null);
            wirePendingRef.current = null;
            setDraftMeta(res.draftMeta || null);
            setCanvas(res.canvas);
            setView(startView(res.canvas));
            setNote('已恢复模板（草稿已清除）');
          }, function (e) { editBusyRef.current = false; setNote('恢复模板失败：' + errText(e)); });
        }
        function toggleEditing() {
          var nextVal = !editing;
          setEditing(nextVal);
          setWireDraft(null);
          wirePendingRef.current = null;
          wireRef.current = null;
          setNote(nextVal ? '编辑连线：拖动输出引脚到输入引脚，或点选两个引脚；选中连线后可删除' : '已退出连线编辑（草稿保留）');
        }

        function onSvgPointerDown(ev) {
          if (ev.button !== 0) return;
          if (wirePendingRef.current) {
            wirePendingRef.current = null;
            setWireDraft(null);
            setNote('已取消连线起点');
            return;
          }
          try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
          panRef.current = { sx: ev.clientX, sy: ev.clientY, vx: view.x, vy: view.y };
          setPanning(true);
          setSelection(null);
        }
        function onSvgPointerMove(ev) {
          if (wirePendingRef.current && !panRef.current && !dragRef.current) {
            var w = clientToWorld(ev);
            setWireDraft({ anchor: wirePendingRef.current, x: w.x, y: w.y });
            return;
          }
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
          inspectSelection({ type: 'node', id: node.id });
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
        function onMiniClick(ev) {
          var el = ev.currentTarget;
          var rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height || !canvas) return;
          var b = canvas.bounds;
          var wx = b.minX + (ev.clientX - rect.left) / rect.width * b.width;
          var wy = b.minY + (ev.clientY - rect.top) / rect.height * b.height;
          var vp = vpRef.current;
          var w = vp ? vp.clientWidth : 900;
          var h = vp ? vp.clientHeight : 620;
          setView(function (v) { return { x: w / 2 - wx * v.k, y: h / 2 - wy * v.k, k: v.k }; });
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
                return h('div', { key: prefix + p.name, className: 'it', title: p.name + ': ' + p.type + (p.required ? '（必填）' : '') + ' · ' + (p.sideLabel || p.side) + '侧' },
                  h('span', { className: 'sp-cv-port-dot', style: { background: p.color || '#64748b' } }),
                  h('span', null, (p.required ? '* ' : '') + p.name + ' : ' + p.type + ' · ' + (p.sideLabel || p.side))
                );
              }) : h('div', { className: 'sp-small' }, '无')
            );
          }
          return h('div', { className: 'sp-cv-ports' }, col('输入', node.inputs, 'in-'), col('输出', node.outputs, 'out-'));
        }
        function errorRow(e, warn) {
          var clickable = !!e.nodeId;
          var props = { key: (warn ? 'w-' : 'e-') + e.code + '-' + e.path, className: 'sp-cv-errline' + (warn ? ' warn' : ''), title: e.path || '' };
        if (clickable) { props.type = 'button'; props.onClick = function () { inspectSelection({ type: 'node', id: e.nodeId }); }; }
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
          kv.push(h('dt', { key: 'dt-shape' }, '形状'), h('dd', { key: 'dd-shape' }, node.shapeLabel || node.shape));
          kv.push(h('dt', { key: 'dt-layer' }, '列 / 坐标'), h('dd', { key: 'dd-layer' }, 'R' + node.layer + ' · ' + Math.round(node.x) + ', ' + Math.round(node.y)));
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
            h('div', { className: 'sp-cv-sec' }, '端口（Schema · 四向引脚）'),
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
              h('dt', null, 'from'), h('dd', { className: 'sp-mono' }, edge.from.node + '.' + edge.from.port + (edge.from.side ? ' [' + edge.from.side + ' 侧]' : '')),
              h('dt', null, 'to'), h('dd', { className: 'sp-mono' }, edge.to.node + '.' + edge.to.port + (edge.to.side ? ' [' + edge.to.side + ' 侧]' : '')),
              h('dt', null, 'kind'), h('dd', null, edge.kind),
              h('dt', null, 'wire'), h('dd', null, h('span', { className: 'sp-cv-port-dot', style: { background: edge.color || '#64748b', marginRight: '4px' } }), (edge.colorKey || 'any') + ' · ' + (edge.strokeWidth || 1.5) + 'px' + (edge.dash ? ' · 虚线' : '')),
              h('dt', null, 'length'), h('dd', null, edge.routeLength !== undefined && edge.routeLength !== null ? String(Math.round(canvasRouteLength(edge.id))) + ' px' : '—'),
              edge.condition !== null ? h('dt', null, 'condition') : null,
              edge.condition !== null ? h('dd', { className: 'sp-mono' }, edge.condition) : null,
              h('dt', null, 'label'), h('dd', null, edge.label || '—')
            ),
            h('p', { className: 'sp-cv-hint' }, edge.variant === 'branch' ? '分支边（control / 橙色虚线）：来自分支节点的控制输出，按条件选择走哪条边；标签贴在出口第一段直线。' : edge.variant === 'loop' ? '循环回边（loop / 红色长虚线）：回到 loop 控制器，受终止条件 / 最大迭代 / 预算约束。' : '数据边：按源端口类型着色（string 绿 / boolean 蓝 / number 琥珀 / array 青粗 / object 紫 / any 灰），沿正交通道避障走线。'),
            editing ? h('div', { style: { margin: '8px 0' } },
              h('button', { type: 'button', className: 'sp-btn sp-cv-del-btn', onClick: function () { removeSelectedEdge(edge.id); } }, '删除此连线')
            ) : null,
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
              h('div', { className: 'cell' }, h('div', { className: 'n' }, String(stats.layers)), h('div', { className: 'k' }, '列（左→右单轴）')),
              h('div', { className: 'cell' }, h('div', { className: 'n' }, stats.branches + ' / ' + stats.joins + ' / ' + stats.humanGates), h('div', { className: 'k' }, '分支 / 汇合 / 人工'))
            ),
            h('p', { className: 'sp-cv-hint' }, '单轴 IDE 式分层（不折行/不蛇形）；四向引脚；矢量形状；彩色语义导线 + 正交避障走线。点击节点或边查看；悬停淡化无关项；滚轮缩放；拖空白平移；拖节点调整布局（仅坐标）；左下语义图例可点击筛选导线。'),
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
                  (l.id || l.controller) + ' · ' + (l.termination && l.termination.expression ? l.termination.expression : '无终止表达式') + ' · max ' + String(l.maxIterations === null || l.maxIterations === undefined ? '—' : l.maxIterations)
                );
              })
            ) : null,
            h('div', { className: 'sp-cv-sec' }, '契约'),
            h('dl', { className: 'sp-cv-kv' },
              h('dt', null, 'contractHash'), h('dd', { className: 'sp-mono', style: { wordBreak: 'break-all' } }, c.contractHash || '—'),
              h('dt', null, 'irDigest'), h('dd', { className: 'sp-mono', style: { wordBreak: 'break-all' } }, c.irDigest || '—'),
              h('dt', null, 'manifest'), h('dd', null, String(c.template.manifestId || '—') + ' · v' + String(c.template.version || '—') + ' · ' + String(c.template.layer || '—'))
            ),
            h('div', { className: 'sp-cv-sec' }, '布局说明'),
            h('div', { className: 'sp-small' }, '当前版本：单轴左→右分层 + 四向端口 + 矢量形状 + 彩色正交导线。网格积木形状与网格吸附按约定暂缓，下一版单独做。')
          );
        }

        var style = h('style', { key: 'sp-cv-style' }, CSS + '\n' + CANVAS_CSS);
        var header = h('div', { className: 'sp-cv-header' },
          h('h2', { className: 'sp-cv-title' }, 'dsh-spinner 编排画布', h('span', { className: 'sp-pill' + (editing ? ' accent' : '') }, editing ? '连线编辑' : '只读'), draftMeta && draftMeta.exists ? h('span', { className: 'sp-pill accent', title: draftMeta.updatedAt ? '草稿保存于 ' + draftMeta.updatedAt : '' }, '草稿') : null),
          h('select', {
            className: 'sp-select sp-cv-select', 'aria-label': '选择 IR 模板', value: templateId, disabled: loading,
            onChange: function (ev) { setTemplateId(ev.target.value); }
          }, CANVAS_TEMPLATE_OPTIONS.map(function (o) { return h('option', { key: o[0], value: o[0] }, o[1] + '（' + o[0] + '）'); })),
          canvas ? h('span', { className: 'sp-pill ' + (canvas.validation.ok ? 'ok' : 'err') }, canvas.validation.ok ? '校验通过' : '校验失败 · ' + canvas.validation.errors.length) : null,
          canvas ? h('span', { className: 'sp-pill' }, canvas.stats.nodes + ' 节点 · ' + canvas.stats.edges + ' 边 · ' + canvas.stats.layers + ' 列') : null,
          canvas ? h('span', { className: 'sp-small sp-mono', title: canvas.contractHash || '' }, fmtHash(canvas.contractHash)) : null,
          h('span', { className: 'sp-cv-spacer' }),
          note ? h('span', { className: 'sp-small' }, note) : null,
          h('button', { type: 'button', className: 'sp-btn' + (editing ? ' sp-cv-active' : ''), disabled: loading, title: '进入/退出连线编辑（只保存到草稿，不改模板文件）', onClick: toggleEditing }, editing ? '完成编辑' : '编辑连线'),
          editing ? h('button', { type: 'button', className: 'sp-btn', disabled: undoRef.current.length === 0 || editBusyRef.current, title: '撤销上一条连线修改', onClick: doUndo }, '撤销') : null,
          editing ? h('button', { type: 'button', className: 'sp-btn', disabled: redoRef.current.length === 0 || editBusyRef.current, title: '重做被撤销的连线修改', onClick: doRedo }, '重做') : null,
          editing ? h('button', { type: 'button', className: 'sp-btn', disabled: !(draftMeta && draftMeta.exists) || editBusyRef.current, title: '丢弃本模板的连线草稿，恢复内置模板', onClick: resetDraft }, '恢复模板') : null,
          h('button', { type: 'button', className: 'sp-btn', disabled: loading, onClick: function () { loadCanvas(templateId); } }, loading ? '加载中…' : '刷新')
        );

        var nodesView = [];
        var nodeMap = {};
        var routes = {};
        var edgesView = [];
        var edgeLabels = [];
        var miniNodes = [];
        var bendHandleEls = [];
        if (canvas && !miniCollapsed) {
          nodesView = canvas.nodes.map(function (n) { return positions[n.id] ? Object.assign({}, n, positions[n.id]) : n; });
          nodesView.forEach(function (n) { nodeMap[n.id] = n; });
          routes = cvRouteAllEdges(nodesView, canvas.edges);
          // 手动转折点：只对用户添加过白点的边改走 [源引脚, ...白点, 目标引脚] 的直段+转角曲线；
          // 其余边继续由 cvRouteAllEdges 实时寻路（自动转角不留点、不显示白点）。
          var manualMap = bendSavedRef.current || {};
          Object.keys(manualMap).forEach(function (edgeId) {
            var pts = manualMap[edgeId];
            if (!Array.isArray(pts) || pts.length === 0) return;
            var edge = canvas.edges.filter(function (e) { return e.id === edgeId; })[0];
            if (!edge) return;
            var fn = nodeMap[edge.from.node], tn = nodeMap[edge.to.node];
            if (!fn || !tn) return;
            var fp = (fn.outputs || []).filter(function (p) { return p.name === edge.from.port; })[0];
            var tp = (tn.inputs || []).filter(function (p) { return p.name === edge.to.port; })[0];
            if (!fp || !tp) return;
            var all = [{ x: fn.x + fp.x, y: fn.y + fp.y }]
              .concat(pts.map(function (p) { return { x: p.x, y: p.y }; }))
              .concat([{ x: tn.x + tp.x, y: tn.y + tp.y }]);
            var len = 0;
            for (var i = 1; i < all.length; i += 1) len += Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y);
            routes[edgeId] = { points: all, length: len, labelPoint: null, manual: true };
          });
        }
        if (bends) {
          // 只渲染用户手动添加的白点（无 tooltip、无详情面板）；系统自动转角不画点。
          // 只读模式白点也保留（不可拖、无详情），这样手动改过的线一眼能和自动布线区分；编辑模式才可拖/双击删除。
          Object.keys(bends).forEach(function (edgeId) {
            var list = bends[edgeId];
            if (!Array.isArray(list)) return;
            list.forEach(function (pt, index) {
              bendHandleEls.push(h('g', {
                key: 'bend-' + edgeId + '-' + index,
                transform: 'translate(' + pt.x + ' ' + pt.y + ')',
                className: 'sp-cv-bend',
                style: { pointerEvents: editing ? 'auto' : 'none', cursor: editing ? 'grab' : 'default' },
                onPointerDown: function (ev) { bendDown(ev, edgeId, index); },
                onPointerMove: bendMoveBend,
                onPointerUp: bendUp,
                onPointerCancel: bendUp,
                onDoubleClick: function (ev) { ev.stopPropagation(); ev.preventDefault(); removeManualBend(edgeId, index); },
                onClick: function (ev) { ev.stopPropagation(); }
              },
                h('circle', { r: 9, className: 'sp-cv-bend-hit', fill: 'transparent' }),
                h('circle', { r: 4.5, className: 'sp-cv-bend-dot' })
              ));
            });
          });
        }
        function routeOf(edge) {
          var r = routes[edge.id];
          if (r) return r;
          if (edge.route && edge.route.length >= 2) return { points: edge.route, length: edge.routeLength || 0, labelPoint: edge.labelPoint || null };
          return null;
        }
        function canvasRouteLength(edgeId) {
          var e = canvas ? canvas.edges.filter(function (x) { return x.id === edgeId; })[0] : null;
          if (!e) return 0;
          var r = routeOf(e);
          return r ? r.length : 0;
        }

        // 悬停/选中焦点：只亮相关节点与边，其余淡化。
        var focus = canvas ? (hover || selection) : null;
        var focusNodes = null, focusEdges = null;
        if (canvas && focus) {
          focusNodes = {}; focusEdges = {};
          if (focus.type === 'node') {
            focusNodes[focus.id] = true;
            canvas.edges.forEach(function (e) {
              if (e.from.node === focus.id || e.to.node === focus.id) { focusEdges[e.id] = true; focusNodes[e.from.node] = true; focusNodes[e.to.node] = true; }
            });
          } else if (focus.type === 'edge') {
            focusEdges[focus.id] = true;
            var fe = canvas.edges.filter(function (e) { return e.id === focus.id; })[0];
            if (fe) { focusNodes[fe.from.node] = true; focusNodes[fe.to.node] = true; }
          }
        }
        function isDimNode(id) { return !!(focusNodes && !focusNodes[id]); }
        function isDimEdge(e) { return !!(focusEdges && !focusEdges[e.id]) || !!(wireFilter && e.colorKey !== wireFilter); }

        if (canvas) {
          canvas.edges.forEach(function (edge) {
            var r = routeOf(edge);
            if (!r || !r.points || r.points.length < 2) return;
            var d = r.manual ? cvCurvedPolyline(r.points, 10) : cvRoundedOrthoPath(r.points, 8);
            var active = selection && selection.type === 'edge' && selection.id === edge.id;
            var dim = isDimEdge(edge);
            var focused = focusEdges && focusEdges[edge.id] && !dim;
            var labelPoint = r.labelPoint || (edge.variant === 'branch' || edge.variant === 'loop' ? cvChooseLabelPoint(r.points, edge.variant) : null);
            var labelNode = null;
            if ((edge.variant === 'branch' || edge.variant === 'loop') && edge.label && labelPoint) {
              // 列间距只有 112px：标签只画紧凑形式（≤16 字符，约 100px 内），完整条件放 <title> 悬停查看，避免压在节点上。
              var txt = canvasTruncate(edge.label, 16);
              var lw = Math.max(20, txt.length * 5.8 + 10);
              labelNode = h('g', { key: 'lab', className: 'sp-cv-edge-label-group' + (dim ? ' dim' : ''), pointerEvents: 'none' },
                h('title', null, edge.label),
                h('rect', { x: labelPoint.x - lw / 2, y: labelPoint.y - 8, width: lw, height: 16, rx: 4, className: 'sp-cv-edge-label-bg' }),
                h('text', { x: labelPoint.x, y: labelPoint.y + 3.2, textAnchor: 'middle', className: 'sp-cv-edge-label' }, txt)
              );
            }
            if (labelNode) edgeLabels.push(labelNode);
            edgesView.push(h('g', { key: edge.id },
              h('path', {
                className: 'sp-cv-edge-hit', d: d,
                onPointerDown: function (ev) { ev.stopPropagation(); },
                onPointerEnter: function () { setHover({ type: 'edge', id: edge.id }); },
                onPointerLeave: function () { setHover(null); },
              onClick: function (ev) { ev.stopPropagation(); inspectSelection({ type: 'edge', id: edge.id }); },
                onDoubleClick: function (ev) { ev.stopPropagation(); if (editing) { ev.preventDefault(); addManualBend(ev, edge); } }
              }),
              h('path', {
                className: 'sp-cv-edge' + (active ? ' selected' : '') + (dim ? ' dim' : '') + (focused ? ' focus' : ''),
                d: d,
                style: { stroke: edge.color || '#64748b', strokeWidth: active ? 3 : (edge.strokeWidth || 1.7), strokeDasharray: active ? 'none' : (edge.dash || undefined) },
                markerEnd: 'url(#sp-arrow-' + edge.colorKey + ')'
              })
            ));
          });
        }
        var nodesEls = nodesView.map(function (node) {
          var selected = selection && selection.type === 'node' && selection.id === node.id;
          var cls = 'sp-cv-node sp-cv-cat-' + node.category + (selected ? ' selected' : '') + (node.errorCount > 0 ? ' has-error' : '') + (isDimNode(node.id) ? ' dim' : '');
          var t = node.text || { cx: node.width / 2, titleY: 30, idY: 47, badgeY: 64, showBadge: true, titleMax: 13, subMax: 20, badgeMax: 26 };
          var badges = (node.badges || []).map(function (b) { return b.id === 'judge' ? '★ judge' : (b.id === 'loop' ? '↺ ' + b.label : b.label); });
          var badgeText = badges.length ? badges.join(' · ') : (node.inputs.length + ' in · ' + node.outputs.length + ' out');
          var pins = node.pins || [];
          var wireAnchor = wireDraft ? wireDraft.anchor : wirePendingRef.current;
          var candMap = editing && wireAnchor ? candidateTargets(wireAnchor.dir) : {};
          var pinEls = [];
          pins.forEach(function (p) {
            var isAnchor = !!(editing && wireAnchor && wireAnchor.node === node.id && wireAnchor.port === p.name && wireAnchor.dir === p.dir);
            var isCand = !!(editing && wireAnchor && candMap[node.id + '\u0000' + p.name]);
            pinEls.push(h('circle', { key: (p.dir || 'in') + '-' + p.name, cx: p.x, cy: p.y, r: p.dir === 'out' ? 3.4 : 3.1, fill: p.color || '#64748b', className: 'sp-cv-pin ' + (p.dir || 'in') },
              h('title', null, (p.dir === 'out' ? '输出 ' : '输入 ') + p.name + ' : ' + p.type + (p.sideLabel ? ' · ' + p.sideLabel + '侧' : ''))
            ));
            if (isAnchor) pinEls.push(h('circle', { key: 'ring-' + p.name, cx: p.x, cy: p.y, r: 7.5, className: 'sp-cv-pin-ring' }));
            if (isCand) pinEls.push(h('circle', { key: 'cand-' + p.name, cx: p.x, cy: p.y, r: 6.5, className: 'sp-cv-pin-cand' }));
            if (editing) {
              pinEls.push(h('circle', {
                key: 'hit-' + (p.dir || 'in') + '-' + p.name, cx: p.x, cy: p.y, r: 10.5, className: 'sp-cv-pin-hit',
                'data-pin-node': node.id, 'data-pin-port': p.name, 'data-pin-dir': p.dir,
                onPointerDown: function (ev) { pinDown(ev, node, p); },
                onPointerMove: function (ev) { pinMove(ev); },
                onPointerUp: function (ev) { pinUp(ev); },
                onPointerCancel: function () { wireRef.current = null; setWireDraft(null); },
                onClick: function (ev) { pinClick(ev, node, p); }
              }));
            }
          });
          var textCls = '';
          return h('g', {
            key: node.id, className: cls, transform: 'translate(' + node.x + ' ' + node.y + ')',
            onPointerDown: function (ev) { nodeDown(ev, node); },
            onPointerMove: function (ev) { nodeMove(ev, node); },
            onPointerUp: function (ev) { nodeUp(ev, node); },
            onPointerCancel: function (ev) { nodeUp(ev, node); },
            onPointerEnter: function () { setHover({ type: 'node', id: node.id }); },
            onPointerLeave: function () { setHover(null); },
                onClick: function (ev) { ev.stopPropagation(); inspectSelection({ type: 'node', id: node.id }); }
          },
            h('title', null, node.id + ' · ' + node.label + (node.shapeLabel ? ' · ' + node.shapeLabel : '') + (node.intent && node.intent.goal ? '\n' + node.intent.goal : '')),
            h('path', { className: 'sp-cv-node-bg', d: node.shapePath || cvShapePath(node.shape, node.width, node.height) }),
            h('text', { x: t.cx, y: t.titleY, textAnchor: 'middle', className: 'sp-cv-node-title' + textCls }, canvasTruncate(node.label, t.titleMax || 13)),
            h('text', { x: t.cx, y: t.idY, textAnchor: 'middle', className: 'sp-cv-node-sub' + textCls }, canvasTruncate(node.id, t.subMax || 20)),
            t.showBadge ? h('text', { x: t.cx, y: t.badgeY || 66, textAnchor: 'middle', className: 'sp-cv-node-badge' + textCls }, canvasTruncate(badgeText, t.badgeMax || 26)) : null,
            node.errorCount > 0 ? h('g', null,
              h('circle', { cx: node.width - 10, cy: 10, r: 8, fill: '#dc2626' }),
              h('text', { x: node.width - 10, y: 13.4, textAnchor: 'middle', fontSize: 11, fontWeight: 700, fill: '#ffffff' }, '!')
            ) : null,
            pinEls
          );
        });

        var svg = null;
        if (canvas) {
          var usedWireKeys = {};
          canvas.edges.forEach(function (e) { usedWireKeys[e.colorKey] = true; });
          var wireColors = canvas.wireColors || {};
          var markers = Object.keys(wireColors).map(function (key) {
            return h('marker', { key: key, id: 'sp-arrow-' + key, viewBox: '0 0 10 10', refX: 9.4, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: 'auto-start-reverse' },
              h('path', { d: 'M 0 0.5 L 10 5 L 0 9.5 z', fill: wireColors[key] })
            );
          });
          var colEls = (canvas.columns || []).map(function (c, i) {
            return h('g', { key: c.label || i },
              h('rect', { className: 'sp-cv-colband' + (i % 2 ? ' alt' : ''), x: c.x, y: c.top, width: c.width, height: c.height, rx: 10 }),
              h('line', { className: 'sp-cv-colguide', x1: c.x - 20, y1: c.top, x2: c.x - 20, y2: c.bottom }),
              h('text', { className: 'sp-cv-collabel', x: c.x + 2, y: c.top - 8 }, c.label)
            );
          });
          svg = h('svg', {
            className: 'sp-cv-svg', role: 'img', 'aria-label': 'dsh-spinner 只读编排画布 ' + canvas.template.name,
            onPointerDown: onSvgPointerDown, onPointerMove: onSvgPointerMove, onPointerUp: endPan, onPointerCancel: endPan
          },
            h('defs', null, markers),
            h('g', { transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + view.k + ')' },
              h('g', { className: 'sp-cv-columns' }, colEls),
              h('g', { className: 'sp-cv-edges' }, edgesView),
              h('g', { className: 'sp-cv-nodes' }, nodesEls),
              h('g', { className: 'sp-cv-edge-labels', pointerEvents: 'none' }, edgeLabels),
              h('g', { className: 'sp-cv-bends' }, bendHandleEls)
            )
          );
        }

        var miniMap = null;
        var wirePreview = null;
        if (editing && wireDraft && wireDraft.anchor) {
          var wa = wireDraft.anchor;
          var dprev = 'M ' + wa.x + ' ' + wa.y + ' L ' + wireDraft.x + ' ' + wa.y + ' L ' + wireDraft.x + ' ' + wireDraft.y;
          wirePreview = h('path', { className: 'sp-cv-wire-preview', d: dprev });
        }
        if (canvas) {
          var mb = canvas.bounds;
          var vpNow = vpRef.current;
          var vpw = vpNow ? vpNow.clientWidth : 900;
          var vph = vpNow ? vpNow.clientHeight : 620;
          var wl = (0 - view.x) / view.k, wt = (0 - view.y) / view.k;
          var ww = vpw / view.k, wh = vph / view.k;
          miniMap = h('div', { className: 'sp-cv-minimap', title: '全景缩略图：点击跳转视口' },
            h('div', { className: 'sp-cv-mini-title' }, '全景 · 点击跳转'),
            h('svg', { viewBox: mb.minX + ' ' + mb.minY + ' ' + mb.width + ' ' + mb.height, preserveAspectRatio: 'xMidYMid meet', onClick: onMiniClick },
              nodesView.map(function (n) { return h('rect', { key: n.id, className: 'sp-cv-mini-node sp-cv-cat-' + n.category, x: n.x, y: n.y, width: n.width, height: n.height, rx: 6 }); }),
              h('rect', { className: 'sp-cv-mini-view', x: wl, y: wt, width: ww, height: wh })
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

        var wireKeys = canvas ? CANVAS_WIRE_ORDER.filter(function (k) { return usedWireKeys[k]; }) : [];
        var legend = canvas ? h('div', { className: 'sp-cv-legend' },
          wireKeys.map(function (k) {
            var col = (canvas.wireColors || {})[k] || '#64748b';
            var on = wireFilter === k;
            return h('button', { key: k, type: 'button', className: 'sp-cv-leg-btn' + (on ? ' on' : ''), title: '点击只看 ' + k + ' 导线，再点取消', onClick: function () { setWireFilter(on ? null : k); } },
              h('span', { className: 'sp-cv-leg-line', style: { borderTopColor: col, borderTopStyle: canvas.edges.some(function (e) { return e.colorKey === k && e.dash; }) ? 'dashed' : 'solid' } }),
              (canvas.wireLabels && canvas.wireLabels[k]) || k
            );
          })
        ) : null;
        var zoomBox = canvas ? h('div', { className: 'sp-cv-zoom' },
          h('button', { type: 'button', className: 'sp-btn', title: '缩小', onClick: function () { zoomBy(1 / 1.2); } }, '−'),
          h('span', { className: 'sp-cv-zoom-val' }, Math.round(view.k * 100) + '%'),
          h('button', { type: 'button', className: 'sp-btn', title: '放大', onClick: function () { zoomBy(1.2); } }, '+'),
          h('button', { type: 'button', className: 'sp-btn', title: '适应视图（总览）', onClick: doFit }, '适应'),
          h('button', { type: 'button', className: 'sp-btn', title: '回到 100%', onClick: function () { zoomTo(1); } }, '100%'),
          h('button', { type: 'button', className: 'sp-btn' + (!miniCollapsed ? ' sp-cv-active' : ''), title: '显示/隐藏右上角缩略图（避免挡住引脚）', onClick: function () { setMiniCollapsed(function (v) { return !v; }); } }, '全景'),
          h('button', { type: 'button', className: 'sp-btn', title: '清除保存的坐标并回到单轴自动分层', onClick: resetLayout }, '整理')
        ) : null;
        useEffect(function () {
          var el = rootRef.current;
          if (!el || typeof el.closest !== 'function') return undefined;
          var scroll = el.closest('[data-conversation-scroll]');
          if (!scroll) return undefined;
          var prev = scroll.getAttribute('data-sp-surface');
          scroll.setAttribute('data-sp-surface', '');
          return function () {
            if (prev === null) scroll.removeAttribute('data-sp-surface');
            else scroll.setAttribute('data-sp-surface', prev);
          };
        }, []);

        return h('div', { className: 'sp-cv-root', ref: rootRef },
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
              editing ? h('div', { className: 'sp-cv-edit-hint' },
                wirePendingRef.current || (wireDraft && wireDraft.anchor) ? (function () { var wa2 = wireDraft && wireDraft.anchor ? wireDraft.anchor : wirePendingRef.current; return '已选起点 ' + wa2.node + '.' + wa2.port + ' → 点击或拖到' + (wa2.dir === 'out' ? '输入' : '输出') + '引脚；点空白取消'; })() : '编辑连线：拖/点引脚连线；选中线删除；双击连线加转折白点；拖白点调线；双击白点删除'
              ) : null,
              wirePreview ? h('svg', { className: 'sp-cv-svg', style: { position: 'absolute', inset: 0, pointerEvents: 'none' }, 'aria-hidden': 'true' },
                h('g', { transform: 'translate(' + view.x + ' ' + view.y + ') scale(' + view.k + ')' }, wirePreview)
              ) : null,
              legend,
              zoomBox,
              miniMap
            ),
            inspector && !inspectorCollapsed ? h('aside', { className: 'sp-cv-inspector has-side-tab' }, inspector) : null,
            inspector ? h('button', { type: 'button', className: 'sp-cv-side-tab' + (inspectorCollapsed ? '' : ' is-open'), title: inspectorCollapsed ? '展开详情侧栏' : '折叠详情侧栏', 'aria-expanded': !inspectorCollapsed, onClick: function () { setInspectorCollapsed(!inspectorCollapsed); } }, inspectorCollapsed ? '‹ 详情' : '收起 ›') : null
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
