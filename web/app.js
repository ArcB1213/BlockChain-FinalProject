"use strict";

const byId = id => document.getElementById(id);
const names = { student: "学生", teacher: "教师", admin: "管理员" };
const orderStatuses = { Active: "进行中", RefundPending: "退款审核中", Closed: "已关闭" };
const lessonStatuses = { Pending: "待确认", Disputed: "争议中", Confirmed: "已核销", Cancelled: "已取消" };
const money = cents => (Number(cents) / 100).toLocaleString("zh-CN", { style: "currency", currency: "CNY" });
let role = "student";
let state = null;
let busy = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function message(text, error = false) {
  const box = byId("feedback");
  box.hidden = !text;
  box.classList.toggle("error", error);
  box.textContent = text;
}

async function api(url, options) {
  const response = await fetch(url, options);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("服务未返回订单数据，请检查本地演示服务。");
  }
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || "请求失败，请刷新后重试。");
  return data;
}

async function readState(orderId) {
  state = await api("/api/state" + (orderId ? "?orderId=" + encodeURIComponent(orderId) : ""));
  if (!state.order && !orderId && state.orders.length) {
    state = await api("/api/state?orderId=" + encodeURIComponent(state.orders[0]));
  }
}

async function load(orderId) {
  busy = true;
  message("");
  render();
  try {
    await readState(orderId);
  } catch (error) {
    state = null;
    message(error.message, true);
  } finally {
    busy = false;
    render();
  }
}

async function act(action, extra = {}) {
  if (busy || !state) return;
  busy = true;
  render();
  message("交易提交中…");
  let hash;
  const orderId = extra.orderId || state.order?.orderId;
  try {
    const result = await api("/api/action", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, role, orderId, ...extra })
    });
    hash = result.txHash;
    await readState(orderId);
    if (action === "register") byId("register").reset();
    message("交易已确认 · " + hash);
  } catch (error) {
    if (hash) state = null;
    message((hash ? "交易已确认 · " + hash + "。读取最新状态失败：" : "") + error.message, true);
  } finally {
    busy = false;
    render();
  }
}

function actionButton(text, action, extra, disabled = false, className) {
  const button = element("button", text, className);
  button.type = "button";
  button.disabled = busy || disabled;
  button.addEventListener("click", () => act(action, extra));
  return button;
}

function drawRecords(order, lessons) {
  const records = byId("records");
  records.replaceChildren();
  byId("lesson-count").textContent = lessons.length + " 条";
  byId("empty").hidden = lessons.length > 0;
  byId("empty").textContent = !state ? "暂未读取到课节记录。" : "此订单暂无课节记录。";
  for (const { lessonId, status } of lessons) {
    const row = element("tr");
    const badge = element("td");
    badge.append(element("span", lessonStatuses[status] || status, "tag " + status));
    const actions = element("div", undefined, "row-actions");
    if (order?.status === "Active" && role === "student" && status === "Pending") {
      actions.append(actionButton("确认核销", "confirm", { lessonId }), actionButton("提出争议", "dispute", { lessonId }));
    }
    if (order?.status === "Active" && role === "admin" && status === "Disputed") {
      actions.append(actionButton("裁定核销", "resolve", { lessonId, charge: true }), actionButton("取消课节", "resolve", { lessonId, charge: false }));
    }
    if (!actions.childNodes.length) actions.append(element("span", "—", "hint"));
    const cell = element("td");
    cell.append(actions);
    row.append(element("td", lessonId), badge, cell);
    records.append(row);
  }
}

function drawActions(order, available) {
  const box = byId("actions");
  box.replaceChildren();
  if (!order) return;
  const block = element("div", undefined, "action-block");
  box.append(block);
  if (order.status === "Closed") {
    block.append(element("p", "订单已关闭。"));
  } else if (order.status === "RefundPending") {
    block.append(element("p", "待审核退款 " + money(order.remainingLessons * order.unitPriceCents)));
    if (role === "admin") block.append(actionButton("批准退款", "reviewRefund", { approve: true }, false, "solid"), actionButton("驳回申请", "reviewRefund", { approve: false }));
  } else if (role === "student") {
    const reserved = Number(order.reservedLessons);
    const canRefund = !reserved && available > 0;
    const note = reserved ? "请先处理预留课节，再申请退还剩余课时。" : available ? "可申请退还 " + available + " 节，共 " + money(available * order.unitPriceCents) + "。" : "课时已用完。";
    block.append(element("p", note), actionButton("申请退款", "requestRefund", {}, !canRefund));
  } else if (role === "teacher") {
    const form = element("form", undefined, "stack");
    const label = element("label", "课节编号");
    const input = element("input");
    input.required = true;
    input.placeholder = "输入新课节编号";
    input.disabled = busy || !available;
    label.append(input);
    const submit = element("button", "提交课节", "solid");
    submit.disabled = input.disabled;
    form.append(label, submit);
    if (!available) form.append(element("p", "当前没有可提交的课时。"));
    form.onsubmit = event => {
      event.preventDefault();
      const lessonId = input.value.trim();
      if (!lessonId) return message("请输入课节编号。", true);
      if (state.lessons.some(lesson => lesson.lessonId === lessonId)) return message("此订单已使用该课节编号。", true);
      act("submit", { lessonId });
    };
    block.append(form);
  } else {
    block.append(element("p", state.lessons.some(lesson => lesson.status === "Disputed") ? "请在课节记录中裁决争议。" : "当前没有待裁决的争议或退款申请。"));
  }
}

function render() {
  const order = state?.order;
  const available = order ? Number(order.remainingLessons) - Number(order.reservedLessons) : 0;
  const online = Boolean(state);
  byId("connection").textContent = busy ? "正在同步" : online ? "本地链已连接" : "连接待恢复";
  byId("connection").classList.toggle("online", online);
  const orders = byId("orders");
  orders.replaceChildren();
  for (const id of state?.orders || []) orders.add(new Option(id, id));
  if (!orders.options.length) orders.add(new Option(online ? "暂无订单" : "暂未读取", ""));
  if (order) orders.value = order.orderId;
  orders.disabled = busy || !state?.orders.length;
  byId("refresh").disabled = busy;
  for (const button of document.querySelectorAll("[data-role]")) {
    button.setAttribute("aria-pressed", String(button.dataset.role === role));
    button.disabled = busy;
  }
  byId("role-label").textContent = names[role];
  byId("order-status").textContent = order ? orderStatuses[order.status] : "—";
  for (const [id, field] of Object.entries({ remaining: "remainingLessons", total: "totalLessons", used: "consumedLessons", reserved: "reservedLessons", refunded: "refundedLessons" })) {
    byId(id).textContent = order?.[field] ?? "—";
  }
  byId("available").textContent = order ? "可提交 " + (order.status === "Active" ? available : 0) + " 节" : "—";
  byId("free-bar").style.width = (order ? 100 * available / order.totalLessons : 0) + "%";
  byId("reserved-bar").style.width = (order ? 100 * order.reservedLessons / order.totalLessons : 0) + "%";
  byId("price").textContent = order ? money(order.unitPriceCents) : "—";
  byId("paid-back").textContent = order ? money(order.refundedAmountCents) : "—";
  drawRecords(order, state?.lessons || []);
  drawActions(order, available);
  const accounts = byId("accounts");
  accounts.replaceChildren();
  for (const key of ["student", "teacher", "admin"]) {
    const address = state?.accounts?.[key];
    const row = element("div", undefined, "account");
    const code = element("code", address ? address.slice(0, 8) + "…" + address.slice(-6) : "—");
    if (address) code.title = address;
    row.append(element("span", names[key]), code);
    accounts.append(row);
  }
  byId("register-card").hidden = role !== "admin";
  for (const control of byId("register").elements) control.disabled = busy || !online;
}

for (const button of document.querySelectorAll("[data-role]")) {
  button.onclick = () => { role = button.dataset.role; message(""); render(); };
}
byId("refresh").onclick = () => load(byId("orders").value);
byId("orders").onchange = event => load(event.target.value);
byId("register").onsubmit = event => {
  event.preventDefault();
  const form = new FormData(event.target);
  const orderId = form.get("orderId").trim();
  const totalLessons = Number(form.get("totalLessons"));
  const unitPriceCents = Math.round(Number(form.get("price")) * 100);
  if (!orderId) return message("请输入订单编号。", true);
  if (state.orders.includes(orderId)) return message("订单编号已存在。", true);
  if (!Number.isSafeInteger(totalLessons) || !Number.isSafeInteger(totalLessons * unitPriceCents)) return message("课时数量或金额过大。", true);
  act("register", { orderId, totalLessons, unitPriceCents });
};
load();
