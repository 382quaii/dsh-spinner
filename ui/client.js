/**
 * dsh-spinner — Web Client settings page (P4).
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
        preview: '/api/spinner/preview'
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
          } catch (error) {
            try { if (typeof console !== 'undefined' && console.warn) console.warn('[dsh-spinner] settings UI registration failed:', error); } catch (e) { /* ignore */ }
          }
        }
      };
    }
  });
})();
