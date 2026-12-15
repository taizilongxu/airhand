import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { watchVisibility, type VisibilityWindow } from "../src/lib/visibility.ts";

function page(hidden = false) {
  const doc = Object.assign(new EventTarget(), { hidden }) as Document & { hidden: boolean };
  return { doc, hide(value: boolean) {
    doc.hidden = value;
    doc.dispatchEvent(new Event("visibilitychange"));
  } };
}

test("网页和弹窗独立读取初值、隐藏和恢复，移除监听后不再通知", () => {
  const main = page(true);
  const popout = page();
  const values: boolean[] = [];
  const off = watchVisibility(main.doc, (v) => values.push(v));
  popout.hide(true);
  main.hide(true);
  main.hide(false);
  main.hide(true);
  off();
  main.hide(false);
  assert.deepEqual(values, [true, false, true]);
});

test("WebView 未发 visibilitychange 时仍能识别最小化；失焦和过期的查询不能暂停视频", async () => {
  const { doc, hide } = page();
  const values: boolean[] = [];
  const checks: ((value: boolean) => void)[] = [];
  let resize!: () => void, focus!: () => void;
  let removed = 0;
  const native: VisibilityWindow = {
    isMinimized: () => new Promise((resolve) => checks.push(resolve)),
    async onResized(cb) { resize = cb; return () => { removed++; }; },
    async onFocusChanged(cb) { focus = cb; return () => { removed++; }; },
  };
  const off = watchVisibility(doc, (v) => values.push(v), Promise.resolve(native));
  await setImmediate();
  checks.shift()!(false);
  focus();
  checks.shift()!(false);
  await setImmediate();
  assert.deepEqual(values, [false]);

  resize();
  checks.shift()!(true);
  await setImmediate();
  assert.deepEqual(values, [false, true]);
  hide(true); // 同时被别的窗口盖住：还在宽限期里
  resize();
  checks.pop()!(false);
  checks.pop()!(true); // 还原之前发出的查询最后返回
  await setImmediate();
  assert.deepEqual(values, [false, true, false], "还原了就可见：只是被盖住还不算看不见");
  hide(false);
  assert.deepEqual(values, [false, true, false]);
  off();
  checks.shift()!(true);
  await setImmediate();
  assert.equal(removed, 2);
  assert.deepEqual(values, [false, true, false]);
});

test("桌面版窗口被盖住要持续一段时间才算看不见，回来马上恢复；网页版照旧马上暂停", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const native: VisibilityWindow = {
    isMinimized: async () => false,
    async onResized() { return () => {}; },
    async onFocusChanged() { return () => {}; },
  };
  const { doc, hide } = page();
  const values: boolean[] = [];
  const off = watchVisibility(doc, (v) => values.push(v), Promise.resolve(native), 30);
  await setImmediate();
  hide(true);
  hide(false); // 切出去马上回来：不暂停
  hide(true);
  t.mock.timers.tick(29);
  assert.deepEqual(values, [false], "宽限期内不算看不见");
  t.mock.timers.tick(1);
  assert.deepEqual(values, [false, true], "盖住超过宽限期才暂停");
  hide(false);
  assert.deepEqual(values, [false, true, false], "回来马上恢复");
  hide(true);
  off(); // 停止观察时清掉还没到期的计时
  t.mock.timers.tick(30);
  assert.deepEqual(values, [false, true, false]);

  const web = page();
  const webValues: boolean[] = [];
  const offWeb = watchVisibility(web.doc, (v) => webValues.push(v), undefined, 30);
  web.hide(true);
  assert.deepEqual(webValues, [false, true], "没有原生窗口：跟着 document.hidden");
  offWeb();
});
