const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CoursePackageManager", function () {
  const orderId = "order-001";
  const lessonId = "lesson-001";
  let manager;
  let admin;
  let student;
  let teacher;
  let outsider;

  beforeEach(async function () {
    [admin, student, teacher, outsider] = await ethers.getSigners();
    manager = await ethers.deployContract("CoursePackageManager");
    await manager.waitForDeployment();
  });

  async function registerPackage(totalLessons = 10n) {
    await manager.registerPackage(orderId, student.address, teacher.address, totalLessons);
  }

  it("registers a ten-lesson package and deducts three distinct lessons", async function () {
    await expect(manager.registerPackage(orderId, student.address, teacher.address, 10n))
      .to.emit(manager, "PackageRegistered")
      .withArgs(orderId, student.address, teacher.address, 10n);

    const initial = await manager.getPackage(orderId);
    expect(initial.student).to.equal(student.address);
    expect(initial.teacher).to.equal(teacher.address);
    expect(initial.totalLessons).to.equal(10n);
    expect(initial.remainingLessons).to.equal(10n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(false);

    const lessons = [lessonId, "lesson-002", "lesson-003"];
    for (const [index, id] of lessons.entries()) {
      const remainingLessons = 9n - BigInt(index);
      await expect(manager.connect(teacher).consumeLesson(orderId, id))
        .to.emit(manager, "LessonConsumed")
        .withArgs(orderId, id, remainingLessons);
      expect((await manager.getPackage(orderId)).remainingLessons).to.equal(remainingLessons);
    }

    const updated = await manager.getPackage(orderId);
    expect(updated.totalLessons).to.equal(10n);
    expect(updated.remainingLessons).to.equal(7n);
    for (const id of lessons) {
      expect(await manager.isLessonConsumed(orderId, id)).to.equal(true);
    }
    expect(await manager.isLessonConsumed(orderId, "lesson-004")).to.equal(false);
  });

  it("rejects a repeated lesson without deducting it again", async function () {
    await registerPackage();
    await manager.connect(teacher).consumeLesson(orderId, lessonId);

    await expect(manager.connect(teacher).consumeLesson(orderId, lessonId))
      .to.be.revertedWithCustomError(manager, "LessonAlreadyConsumed");

    expect((await manager.getPackage(orderId)).remainingLessons).to.equal(9n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(true);
  });

  it("allows only the administrator to register packages", async function () {
    for (const signer of [student, teacher, outsider]) {
      await expect(manager.connect(signer).registerPackage(orderId, student.address, teacher.address, 10n))
        .to.be.revertedWithCustomError(manager, "Unauthorized");
    }
    await expect(manager.getPackage(orderId))
      .to.be.revertedWithCustomError(manager, "PackageNotFound");
  });

  it("allows only the assigned teacher to consume a lesson", async function () {
    await registerPackage();

    await manager.registerPackage("order-002", student.address, outsider.address, 10n);

    for (const signer of [admin, student, outsider]) {
      await expect(manager.connect(signer).consumeLesson(orderId, lessonId))
        .to.be.revertedWithCustomError(manager, "Unauthorized");
    }

    expect((await manager.getPackage(orderId)).remainingLessons).to.equal(10n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(false);
  });

  it("rejects re-registration without replacing the package or resetting its usage", async function () {
    await registerPackage();
    await manager.connect(teacher).consumeLesson(orderId, lessonId);

    await expect(manager.registerPackage(orderId, outsider.address, admin.address, 20n))
      .to.be.revertedWithCustomError(manager, "PackageAlreadyRegistered");

    const registered = await manager.getPackage(orderId);
    expect(registered.student).to.equal(student.address);
    expect(registered.teacher).to.equal(teacher.address);
    expect(registered.totalLessons).to.equal(10n);
    expect(registered.remainingLessons).to.equal(9n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(true);
  });

  it("prevents deduction when a package has no lessons left", async function () {
    await registerPackage(1n);
    await expect(manager.connect(teacher).consumeLesson(orderId, lessonId))
      .to.emit(manager, "LessonConsumed")
      .withArgs(orderId, lessonId, 0n);

    const nextLesson = "lesson-002";
    await expect(manager.connect(teacher).consumeLesson(orderId, nextLesson))
      .to.be.revertedWithCustomError(manager, "NoRemainingLessons");

    expect((await manager.getPackage(orderId)).remainingLessons).to.equal(0n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(true);
    expect(await manager.isLessonConsumed(orderId, nextLesson)).to.equal(false);
  });

  it("rejects registrations with an empty order ID, zero address, or zero lessons", async function () {
    await expect(manager.registerPackage("", student.address, teacher.address, 10n))
      .to.be.revertedWithCustomError(manager, "EmptyOrderId");
    await expect(manager.registerPackage(orderId, ethers.ZeroAddress, teacher.address, 10n))
      .to.be.revertedWithCustomError(manager, "ZeroAddress");
    await expect(manager.registerPackage(orderId, student.address, ethers.ZeroAddress, 10n))
      .to.be.revertedWithCustomError(manager, "ZeroAddress");
    await expect(manager.registerPackage(orderId, student.address, teacher.address, 0n))
      .to.be.revertedWithCustomError(manager, "InvalidTotalLessons");
    await expect(manager.getPackage(orderId))
      .to.be.revertedWithCustomError(manager, "PackageNotFound");
  });

  it("rejects empty identifiers and unknown orders when consuming lessons", async function () {
    await registerPackage();
    const unregistered = "order-unknown";

    await expect(manager.connect(teacher).consumeLesson("", lessonId))
      .to.be.revertedWithCustomError(manager, "EmptyOrderId");
    await expect(manager.connect(teacher).consumeLesson(orderId, ""))
      .to.be.revertedWithCustomError(manager, "EmptyLessonId");
    await expect(manager.connect(teacher).consumeLesson(unregistered, lessonId))
      .to.be.revertedWithCustomError(manager, "PackageNotFound");
    await expect(manager.getPackage(unregistered))
      .to.be.revertedWithCustomError(manager, "PackageNotFound");
    await expect(manager.isLessonConsumed(unregistered, lessonId))
      .to.be.revertedWithCustomError(manager, "PackageNotFound");

    expect((await manager.getPackage(orderId)).remainingLessons).to.equal(10n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(false);
  });

  it("tracks the same lesson ID independently across packages", async function () {
    await registerPackage();
    const otherOrder = "order-002";
    await manager.registerPackage(otherOrder, student.address, teacher.address, 3n);

    await manager.connect(teacher).consumeLesson(orderId, lessonId);
    expect((await manager.getPackage(otherOrder)).remainingLessons).to.equal(3n);
    expect(await manager.isLessonConsumed(otherOrder, lessonId)).to.equal(false);

    await manager.connect(teacher).consumeLesson(otherOrder, lessonId);
    expect((await manager.getPackage(orderId)).remainingLessons).to.equal(9n);
    expect((await manager.getPackage(otherOrder)).remainingLessons).to.equal(2n);
    expect(await manager.isLessonConsumed(orderId, lessonId)).to.equal(true);
    expect(await manager.isLessonConsumed(otherOrder, lessonId)).to.equal(true);
  });
});
