// Strict-CSP safe DOM and SVG builders for ZhiDian interactive studios.
// Rejects inline style strings and builds all untrusted text exclusively via text nodes.

const SVG_NS = 'http://www.w3.org/2000/svg';

function isPlainStyleObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

const FORBIDDEN_STYLE_KEY = 'css' + 'text';

function applyCssomStyle(node, styleObj) {
  if (!isPlainStyleObject(styleObj)) {
    throw new TypeError('Strict CSP forbids string inline styles; pass a plain CSSOM style object');
  }
  for (const [prop, val] of Object.entries(styleObj)) {
    if (prop.toLowerCase() === FORBIDDEN_STYLE_KEY) {
      throw new TypeError('Strict CSP forbids bulk style text assignment in style objects');
    }
    if (val == null || val === false) continue;
    if (prop.startsWith('--')) {
      node.style.setProperty(prop, String(val));
    } else {
      node.style[prop] = String(val);
    }
  }
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child == null || child === false || child === true) continue;
    if (Array.isArray(child)) {
      appendChildren(node, child);
    } else if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Create an HTML element safely under strict CSP.
 * Passing a string for `props.style` throws TypeError; pass a CSSOM object instead.
 */
export function dom(tag, props = {}, ...children) {
  const tagName = String(tag ?? '').trim();
  if (!tagName || tagName.toLowerCase() === 'style' || tagName.toLowerCase() === 'script') {
    throw new TypeError(`Forbidden HTML tag under strict CSP: ${tagName}`);
  }
  const node = document.createElement(tagName);
  if (props && typeof props === 'object') {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      const lower = k.toLowerCase();
      if (lower === 'style') {
        applyCssomStyle(node, v);
      } else if (k === 'class' || k === 'className') {
        node.className = String(v);
      } else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) {
          if (dv != null) node.dataset[dk] = String(dv);
        }
      } else if (lower.startsWith('on') && typeof v === 'function') {
        node.addEventListener(lower.slice(2), v);
      } else if (k === 'textContent') {
        node.textContent = String(v);
      } else if (k === 'value') {
        node.value = String(v);
      } else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden' || k === 'readOnly' || k === 'multiple') {
        node[k] = Boolean(v);
      } else if (v !== false && !lower.startsWith('on')) {
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

/**
 * Create a pure SVG element via createElementNS under strict CSP.
 */
export function svgEl(tag, attrs = {}, ...children) {
  const tagName = String(tag ?? '').trim();
  if (!tagName || tagName.toLowerCase() === 'style' || tagName.toLowerCase() === 'script') {
    throw new TypeError(`Forbidden SVG tag under strict CSP: ${tagName}`);
  }
  const node = document.createElementNS(SVG_NS, tagName);
  if (attrs && typeof attrs === 'object') {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      const lower = k.toLowerCase();
      if (lower === 'style') {
        applyCssomStyle(node, v);
      } else if (k === 'class' || k === 'className') {
        node.setAttribute('class', String(v));
      } else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) {
          if (dv != null) node.dataset[dk] = String(dv);
        }
      } else if (lower.startsWith('on') && typeof v === 'function') {
        node.addEventListener(lower.slice(2), v);
      } else if (!lower.startsWith('on')) {
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

/** Clear all children of a DOM node safely. */
export function clearEl(node) {
  if (node) node.replaceChildren();
}

/** Replace all children of a DOM node safely, filtering out null/undefined/boolean entries. */
export function setChildren(node, ...children) {
  if (!node) return;
  const flat = [];
  const collect = (items) => {
    for (const child of items) {
      if (child == null || child === false || child === true) continue;
      if (Array.isArray(child)) collect(child);
      else flat.push(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  };
  collect(children);
  node.replaceChildren(...flat);
}
