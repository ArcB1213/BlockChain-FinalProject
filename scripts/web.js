const http = require("node:http");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { ethers, run } = require("hardhat");

const port = 4173;
const files = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/style.css", ["style.css", "text/css"]],
]);
const packageStates = ["Active", "RefundPending", "Closed"];
const lessonStates = ["None", "Pending", "Disputed", "Confirmed", "Cancelled"];
const messages = {
  Unauthorized: "当前账户无权执行这项操作。",
  EmptyOrderId: "请填写订单编号。",
  EmptyLessonId: "请填写课节编号。",
  PackageAlreadyRegistered: "订单编号已登记。",
  PackageNotFound: "找不到这笔订单。",
  InvalidPackageStatus: "订单当前状态不支持这项操作，请刷新后查看。",
  InvalidLessonStatus: "课节当前状态不支持这项操作，请核对编号和处理记录。",
  NoRemainingLessons: "可用课时不足。",
  LessonsReserved: "请先处理待确认或有争议的课节。",
};

// 固定的三名本地测试账户只用于课堂演示。
async function deployDemo() {
  const [admin, student, teacher] = await ethers.getSigners();
  const manager = await ethers.deployContract("CoursePackageManager", [], admin);
  await manager.waitForDeployment();
  const order = "ORDER-001";
  await (await manager.registerPackage(order, student.address, teacher.address, 10, 10000)).wait();
  for (const lesson of ["L01", "L02", "L03"]) {
    await (await manager.connect(teacher).submitLesson(order, lesson)).wait();
    if (lesson !== "L03") await (await manager.connect(student).confirmLesson(order, lesson)).wait();
  }
  return { manager, signers: { admin, student, teacher } };
}

// 固定区块高度，保证订单、课节和余额来自同一时刻。
async function readState({ manager, signers }, selected) {
  const blockTag = await ethers.provider.getBlockNumber();
  const registered = await manager.queryFilter(manager.filters.PackageRegistered(), 0, blockTag);
  const orders = registered.map((event) => event.args.orderId);
  const accounts = Object.fromEntries(Object.entries(signers).map(([role, signer]) => [role, signer.address]));
  const orderId = selected ?? orders[0];
  if (!orderId) return { orders, order: null, lessons: [], accounts };
  const p = await manager.getPackage(orderId, { blockTag });
  const submitted = await manager.queryFilter(manager.filters.LessonSubmitted(), 0, blockTag);
  const lessons = await Promise.all(submitted.filter((event) => event.args.orderId === orderId)
    .map(async ({ args: { lessonId } }) => ({
      lessonId, status: lessonStates[await manager.getLessonStatus(orderId, lessonId, { blockTag })],
    })));
  const order = {
    orderId, status: packageStates[p.status],
    totalLessons: Number(p.totalLessons), remainingLessons: Number(p.remainingLessons),
    reservedLessons: Number(p.reservedLessons), consumedLessons: Number(p.totalLessons - p.remainingLessons - p.refundedLessons),
    unitPriceCents: Number(p.unitPriceCents), refundedLessons: Number(p.refundedLessons),
    refundedAmountCents: Number(p.refundedCents),
  };
  return { orders, order, lessons, accounts };
}

function badRequest(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function identifier(value) {
  if (typeof value !== "string" || !value.trim()) throw badRequest("编号不能为空。");
  return value.trim();
}

function decision(value) {
  if (typeof value !== "boolean") throw badRequest("请选择处理结论。");
  return value;
}

async function transact({ manager, signers }, body) {
  if (!body || !Object.hasOwn(signers, body.role)) throw badRequest("请选择演示角色。");
  const contract = manager.connect(signers[body.role]);
  const order = identifier(body.orderId);
  switch (body.action) {
    case "register": {
      const { totalLessons, unitPriceCents } = body;
      if (![totalLessons, unitPriceCents].every((n) => Number.isSafeInteger(n) && n > 0) ||
          !Number.isSafeInteger(totalLessons * unitPriceCents)) {
        throw badRequest("请输入有效的正整数课时和单价（分），且总金额不能超过整数精度。");
      }
      return contract.registerPackage(order, signers.student.address, signers.teacher.address, totalLessons, unitPriceCents);
    }
    case "submit": return contract.submitLesson(order, identifier(body.lessonId));
    case "confirm": return contract.confirmLesson(order, identifier(body.lessonId));
    case "dispute": return contract.disputeLesson(order, identifier(body.lessonId));
    case "resolve": return contract.resolveDispute(order, identifier(body.lessonId), decision(body.charge));
    case "requestRefund": return contract.requestRefund(order);
    case "reviewRefund": return contract.reviewRefund(order, decision(body.approve));
    default: throw badRequest("未知操作。");
  }
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw badRequest("请求过大。");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw badRequest("请求内容不是有效的 JSON。"); }
}

function reply(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function main() {
  await run("compile");
  const demo = await deployDemo();
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      if (!hosts.has(req.headers.host)) return reply(res, 403, { error: "仅接受本机演示请求。" });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === "GET" && url.pathname === "/api/state") {
        return reply(res, 200, await readState(demo, url.searchParams.get("orderId")));
      }
      if (req.method === "POST" && url.pathname === "/api/action") {
        if (req.headers.origin && req.headers.origin !== url.origin) return reply(res, 403, { error: "来源不匹配。" });
        if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
          return reply(res, 415, { error: "需要 JSON 请求。" });
        }
        const tx = await transact(demo, await readJson(req));
        await tx.wait();
        return reply(res, 200, { txHash: tx.hash });
      }
      const asset = files.get(url.pathname);
      if (req.method !== "GET" || !asset) return reply(res, 404, { error: "找不到该页面。" });
      const data = await readFile(path.join(__dirname, "../web", asset[0]));
      res.writeHead(200, { "Content-Type": asset[1] + "; charset=utf-8" });
      res.end(data);
    } catch (error) {
      const name = typeof error.data === "string" ? demo.manager.interface.parseError(error.data)?.name : null;
      const message = name && messages[name];
      if (!message && !error.statusCode) console.error(error);
      reply(res, error.statusCode || (message ? 409 : 500), {
        error: message || (error.statusCode ? error.message : "操作失败，请查看本地服务终端。"),
      });
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`课时工作台已启动：http://127.0.0.1:${port}（Ctrl+C 结束本次演示）`));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
