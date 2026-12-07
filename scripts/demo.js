const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

async function main() {
  const [admin, student, teacher] = await ethers.getSigners();
  const manager = await ethers.deployContract("CoursePackageManager", [], admin);
  await manager.waitForDeployment();
  console.log("合约已部署到本地测试网络：", await manager.getAddress());

  const order = "ORDER-001";
  const teaching = manager.connect(teacher);
  const learning = manager.connect(student);
  await (await manager.registerPackage(order, student.address, teacher.address, 10)).wait();
  console.log("管理员为学员登记了 10 节英语口语课。");

  for (const lesson of ["L01", "L02", "L03"]) {
    await (await teaching.consumeLesson(order, lesson)).wait();
    const { remainingLessons } = await learning.getPackage(order);
    console.log(`教师核销 ${lesson}，学员查到还剩 ${remainingLessons} 节。`);
  }

  try {
    await (await teaching.consumeLesson(order, "L03")).wait();
    assert.fail("重复核销应当失败");
  } catch (error) {
    if (typeof error.data !== "string" ||
        manager.interface.parseError(error.data)?.name !== "LessonAlreadyConsumed") {
      throw error;
    }
    console.log("再次核销 L03，合约拒绝了重复扣课。");
  }

  const { remainingLessons } = await learning.getPackage(order);
  assert.equal(remainingLessons, 7n);
  assert.equal(await learning.isLessonConsumed(order, "L03"), true);
  console.log("学员复核：L03 已核销，余额仍为 7 节。");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
