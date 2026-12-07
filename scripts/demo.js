const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

async function main() {
  const [admin, student, teacher] = await ethers.getSigners();
  const manager = await ethers.deployContract("CoursePackageManager", [], admin);
  await manager.waitForDeployment();
  const order = "ORDER-001";
  const teaching = manager.connect(teacher);
  const learning = manager.connect(student);

  await (await manager.registerPackage(order, student.address, teacher.address, 10, 10000)).wait();
  console.log("管理员登记 10 节课，每节 100 元，合计 1,000 元。");
  for (const lesson of ["L01", "L02", "L03"]) {
    await (await teaching.submitLesson(order, lesson)).wait();
    await (await learning.confirmLesson(order, lesson)).wait();
    const { remainingLessons } = await manager.getPackage(order);
    console.log(`教师提交 ${lesson}，学员确认，剩余 ${remainingLessons} 节。`);
  }
  await (await teaching.submitLesson(order, "L04")).wait();
  await (await learning.disputeLesson(order, "L04")).wait();
  const disputed = await manager.getPackage(order);
  assert.equal(disputed.remainingLessons, 7n);
  assert.equal(disputed.reservedLessons, 1n);
  console.log("学员对 L04 提出异议：剩余 7 节，其中 1 节待处理。");
  await (await manager.resolveDispute(order, "L04", false)).wait();
  assert.equal((await manager.getPackage(order)).reservedLessons, 0n);
  console.log("管理员撤销 L04，预留解除，仍剩 7 节。");
  await (await learning.requestRefund(order)).wait();
  assert.equal((await manager.getPackage(order)).status, 1n);
  console.log("学员申请退回剩余课时，订单进入退款审核。");
  await (await manager.reviewRefund(order, true)).wait();
  const closed = await manager.getPackage(order);
  assert.equal(closed.status, 2n);
  assert.equal(closed.remainingLessons, 0n);
  assert.equal(closed.refundedLessons, 7n);
  assert.equal(closed.refundedCents, 70000n);
  console.log("退款获批，订单关闭。结算结果：已上 3 节，已退 7 节，模拟退款 700 元。");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
