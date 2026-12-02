// Loads the real Watchfloor source (src/js, minus the boot file) into a Node VM with a
// do-nothing DOM, so the pure logic can be unit-tested without a browser or any dependency.
//
//   const wf = load();                 // fresh app state
//   const wf = load({storage:{...}});  // pre-filled localStorage (keys without the "watchfloor:" prefix)
//   wf('parseHunt')('host:x')          // read any top-level binding by name
//   wf("covTactic = 'Impact'")         // or run code inside the app's scope
//
// The DOM stub answers every property access and call with another stub, iterates as empty,
// and remembers assigned properties, which is enough for top-level setup code to run.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {scriptSource} from '../scripts/build.mjs';

// Same source as the real build (domain modules plus src/js), minus the boot file
const code = scriptSource({exclude:['99-boot.js']});
// Strict-mode direct eval can read the IIFE's private bindings, so tests reach internals by name.
// WF_BOOT is a parameter, as in the real build (scripts/build.mjs), so 'use strict' stays the first statement
const bundle = `(function(WF_BOOT){\n${code}\n;globalThis.__wf = name => eval(name);\n})(globalThis.__wfBoot);`;
const script = new vm.Script(bundle, {filename:'watchfloor-test-bundle.js'});

function stub(){
  const props = new Map();
  const target = function(){};
  return new Proxy(target, {
    get(_, k){
      if (props.has(k)) return props.get(k);
      if (k === Symbol.iterator) return function*(){};
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'length') return 0;
      if (k === 'then') return undefined;
      const s = stub(); props.set(k, s); return s;
    },
    set(_, k, v){ props.set(k, v); return true; },
    apply(){ return stub(); },
    construct(){ return stub(); },
  });
}

export function load({storage = {}, boot} = {}){
  const mem = new Map(Object.entries(storage).map(([k, v]) => ['watchfloor:' + k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const localStorage = {getItem:k => mem.has(k) ? mem.get(k) : null, setItem:(k, v) => mem.set(k, String(v)), removeItem:k => mem.delete(k), key:i => [...mem.keys()][i] ?? null, get length(){ return mem.size; }};
  const ctx = {
    console, Math, Date, JSON, Intl, Array, Object, String, Number, Boolean, Symbol, Map, Set, WeakMap, Promise, RegExp, Error, TypeError, Proxy, Reflect, Uint8Array, ArrayBuffer, Blob, URL, structuredClone,
    document:stub(), navigator:{userAgent:'node', clipboard:null}, history:stub(), location:{hash:'', search:'', href:'http://test/'},
    localStorage, sessionStorage:localStorage,
    matchMedia:() => ({matches:false, addEventListener(){}, addListener(){}}),
    requestAnimationFrame:() => 0, cancelAnimationFrame(){}, setTimeout:() => 0, clearTimeout(){}, setInterval:() => 0, clearInterval(){},
    getComputedStyle:() => stub(), MutationObserver:class{ observe(){} disconnect(){} }, ResizeObserver:class{ observe(){} disconnect(){} },
    IntersectionObserver:class{ observe(){} disconnect(){} }, Event:class{}, CustomEvent:class{}, HTMLSelectElement:class{}, HTMLElement:class{}, Element:class{},
    performance:{now:() => Date.now()}, innerWidth:1440, innerHeight:900, devicePixelRatio:1, addEventListener(){}, removeEventListener(){},
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  ctx.__wfBoot = boot; // how the app was started: undefined (browser), or {mode:'api', workspace | error}
  vm.createContext(ctx);
  script.runInContext(ctx, {timeout:10000});
  const wf = ctx.__wf;
  wf("current = 'reports'"); // a view that refresh() does not re-render, so state changes need no DOM
  wf.storage = mem;
  return wf;
}
