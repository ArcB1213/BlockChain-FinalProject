const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("CoursePackageManager", function () {
  const order = "order-001";
  const lesson = "lesson-001";
  const price = 12345n;
  const Active = 0n, RefundPending = 1n, Closed = 2n;
  const status = { None: 0n, Submitted: 1n, Disputed: 2n, Consumed: 3n, Cancelled: 4n };
  let manager, admin, student, teacher, otherStudent, otherTeacher;

  beforeEach(async function () {
    [admin, student, teacher, otherStudent, otherTeacher] = await ethers.getSigners();
    manager = await ethers.deployContract("CoursePackageManager");
    await manager.waitForDeployment();
  });

  function register(total = 10n) {
    return manager.registerPackage(order, student.address, teacher.address, total, price);
  }

  function submit(id = lesson) {
    return manager.connect(teacher).submitLesson(order, id);
  }

  function confirm(id = lesson) {
    return manager.connect(student).confirmLesson(order, id);
  }

  function dispute(id = lesson) {
    return manager.connect(student).disputeLesson(order, id);
  }

  function refund() {
    return manager.connect(student).requestRefund(order);
  }

  async function checkPackage(remaining, reserved, state = Active, refunded = 0n) {
    const p = await manager.getPackage(order);
    expect(p.remainingLessons).to.equal(remaining);
    expect(p.reservedLessons).to.equal(reserved);
    expect(p.status).to.equal(state);
    expect(p.refundedLessons).to.equal(refunded);
    expect(p.refundedCents).to.equal(refunded * price);
  }

  function rejects(transaction, error) {
    return expect(transaction).to.be.revertedWithCustomError(manager, error);
  }

  it("records the deployer, parties, immutable price and original balance", async function () {
    expect(await manager.admin()).to.equal(admin.address);
    await expect(register()).to.emit(manager, "PackageRegistered")
      .withArgs(order, student.address, teacher.address, 10n, price);
    const p = await manager.getPackage(order);
    expect(p.student).to.equal(student.address);
    expect(p.teacher).to.equal(teacher.address);
    expect(p.totalLessons).to.equal(10n);
    expect(p.unitPriceCents).to.equal(price);
    await checkPackage(10n, 0n);
    expect(await manager.getLessonStatus(order, lesson)).to.equal(status.None);
    expect(await manager.isLessonConsumed(order, lesson)).to.equal(false);
  });

  it("rejects registrations outside the admin account and prevents replacing existing orders", async function () {
    for (const actor of [student, teacher, otherStudent]) {
      await rejects(manager.connect(actor).registerPackage(order, student.address, teacher.address, 4, price),
        "Unauthorized");
    }
    await register();
    await submit();
    await rejects(manager.registerPackage(order, otherStudent.address, otherTeacher.address, 8n, 1n),
      "PackageAlreadyRegistered");
    await checkPackage(10n, 1n);
    const p = await manager.getPackage(order);
    expect(p.student).to.equal(student.address);
    expect(p.teacher).to.equal(teacher.address);
    expect(p.unitPriceCents).to.equal(price);
  });

  it("rejects empty IDs, zero addresses, zero quantities and unrepresentable package values", async function () {
    const create = (...args) => manager.registerPackage(...args);
    await rejects(create("", student.address, teacher.address, 1, price), "EmptyOrderId");
    await rejects(create(order, ethers.ZeroAddress, teacher.address, 1, price), "ZeroAddress");
    await rejects(create(order, student.address, ethers.ZeroAddress, 1, price), "ZeroAddress");
    await rejects(register(0n), "InvalidTotalLessons");
    await rejects(create(order, student.address, teacher.address, 1, 0), "InvalidPrice");
    await rejects(create(order, student.address, teacher.address, 2, ethers.MaxUint256), "InvalidPrice");
    await rejects(manager.getPackage(order), "PackageNotFound");
    await create(order, student.address, teacher.address, 1, ethers.MaxUint256);
    await refund();
    await manager.reviewRefund(order, true);
    expect((await manager.getPackage(order)).refundedCents).to.equal(ethers.MaxUint256);
  });

  it("rejects unknown orders and empty lesson IDs on read and write paths", async function () {
    await register();
    for (const [id, error] of [["", "EmptyOrderId"], ["missing", "PackageNotFound"]]) {
      await rejects(manager.getPackage(id), error);
      await rejects(manager.getLessonStatus(id, lesson), error);
      await rejects(manager.isLessonConsumed(id, lesson), error);
      await rejects(manager.connect(teacher).submitLesson(id, lesson), error);
      await rejects(manager.connect(student).confirmLesson(id, lesson), error);
      await rejects(manager.connect(student).disputeLesson(id, lesson), error);
      await rejects(manager.resolveDispute(id, lesson, true), error);
      await rejects(manager.connect(student).requestRefund(id), error);
      await rejects(manager.reviewRefund(id, true), error);
    }
    await rejects(manager.getLessonStatus(order, ""), "EmptyLessonId");
    await rejects(manager.isLessonConsumed(order, ""), "EmptyLessonId");
    await rejects(submit(""), "EmptyLessonId");
    await rejects(confirm(""), "EmptyLessonId");
    await rejects(dispute(""), "EmptyLessonId");
    await rejects(manager.resolveDispute(order, "", false), "EmptyLessonId");
  });

  it("reserves each submission and deducts only on student confirmation", async function () {
    await register();
    for (const [index, id] of [lesson, "lesson-002", "lesson-003"].entries()) {
      const before = 10n - BigInt(index);
      await expect(submit(id)).to.emit(manager, "LessonSubmitted").withArgs(order, id);
      await checkPackage(before, 1n);
      expect(await manager.getLessonStatus(order, id)).to.equal(status.Submitted);
      expect(await manager.isLessonConsumed(order, id)).to.equal(false);
      await expect(confirm(id)).to.emit(manager, "LessonConsumed").withArgs(order, id, before - 1n);
      await checkPackage(before - 1n, 0n);
      expect(await manager.getLessonStatus(order, id)).to.equal(status.Consumed);
      expect(await manager.isLessonConsumed(order, id)).to.equal(true);
    }
  });

  it("binds submission, confirmation, dispute and refund requests to the order parties", async function () {
    await register();
    await manager.registerPackage("order-002", otherStudent.address, otherTeacher.address, 1, price);
    for (const actor of [admin, student, otherTeacher, otherStudent]) {
      await rejects(manager.connect(actor).submitLesson(order, lesson), "Unauthorized");
    }
    await submit();
    for (const actor of [admin, teacher, otherTeacher, otherStudent]) {
      await rejects(manager.connect(actor).confirmLesson(order, lesson), "Unauthorized");
      await rejects(manager.connect(actor).disputeLesson(order, lesson), "Unauthorized");
      await rejects(manager.connect(actor).requestRefund(order), "Unauthorized");
    }
    await checkPackage(10n, 1n);
  });

  it("never allows a reservation to exceed the remaining balance", async function () {
    await register(2n);
    await submit();
    await submit("lesson-002");
    await checkPackage(2n, 2n);
    await rejects(submit("lesson-003"), "NoRemainingLessons");
    await confirm("lesson-002");
    await checkPackage(1n, 1n);
    await rejects(submit("lesson-003"), "NoRemainingLessons");
    await confirm();
    await checkPackage(0n, 0n);
    await rejects(submit("lesson-003"), "NoRemainingLessons");
    await rejects(refund(), "NoRemainingLessons");
  });

  it("rejects skipped steps, duplicate submissions and replay after confirmation", async function () {
    await register();
    await rejects(confirm(), "InvalidLessonStatus");
    await rejects(dispute(), "InvalidLessonStatus");
    await rejects(manager.resolveDispute(order, lesson, false), "InvalidLessonStatus");
    await submit();
    await rejects(submit(), "InvalidLessonStatus");
    await rejects(manager.resolveDispute(order, lesson, true), "InvalidLessonStatus");
    await confirm();
    await rejects(submit(), "InvalidLessonStatus");
    await rejects(confirm(), "InvalidLessonStatus");
    await rejects(dispute(), "InvalidLessonStatus");
    await rejects(manager.resolveDispute(order, lesson, true), "InvalidLessonStatus");
    await checkPackage(9n, 0n);
  });

  it("keeps disputed lessons reserved and allows only admin to decide", async function () {
    await register(1n);
    await submit();
    await expect(dispute()).to.emit(manager, "LessonDisputed").withArgs(order, lesson);
    expect(await manager.getLessonStatus(order, lesson)).to.equal(status.Disputed);
    await checkPackage(1n, 1n);
    await rejects(submit("lesson-002"), "NoRemainingLessons");
    await rejects(confirm(), "InvalidLessonStatus");
    await rejects(dispute(), "InvalidLessonStatus");
    for (const actor of [teacher, student, otherTeacher]) {
      await rejects(manager.connect(actor).resolveDispute(order, lesson, true), "Unauthorized");
      await rejects(manager.connect(actor).resolveDispute(order, lesson, false), "Unauthorized");
    }
    await expect(manager.resolveDispute(order, lesson, true))
      .to.emit(manager, "DisputeResolved").withArgs(order, lesson, true)
      .and.to.emit(manager, "LessonConsumed").withArgs(order, lesson, 0);
    await checkPackage(0n, 0n);
    expect(await manager.isLessonConsumed(order, lesson)).to.equal(true);
    await rejects(manager.resolveDispute(order, lesson, false), "InvalidLessonStatus");
  });

  it("cancels a disputed lesson once and frees its capacity for a different lesson", async function () {
    await register(1n);
    await submit();
    await dispute();
    await expect(manager.resolveDispute(order, lesson, false))
      .to.emit(manager, "DisputeResolved").withArgs(order, lesson, false);
    expect(await manager.getLessonStatus(order, lesson)).to.equal(status.Cancelled);
    expect(await manager.isLessonConsumed(order, lesson)).to.equal(false);
    await checkPackage(1n, 0n);
    await rejects(manager.resolveDispute(order, lesson, true), "InvalidLessonStatus");
    await rejects(submit(), "InvalidLessonStatus");
    await rejects(confirm(), "InvalidLessonStatus");
    await submit("replacement");
    await confirm("replacement");
    await checkPackage(0n, 0n);
  });

  it("requires every pending or disputed lesson to be settled before refund", async function () {
    await register();
    await submit();
    await rejects(refund(), "LessonsReserved");
    await dispute();
    await rejects(refund(), "LessonsReserved");
    await submit("lesson-002");
    await manager.resolveDispute(order, lesson, false);
    await rejects(refund(), "LessonsReserved");
    await confirm("lesson-002");
    await expect(refund()).to.emit(manager, "RefundRequested").withArgs(order, 9n, price * 9n);
    await checkPackage(9n, 0n, RefundPending);
  });

  it("freezes refund requests until the deployer reviews them", async function () {
    await register();
    await rejects(manager.reviewRefund(order, true), "InvalidPackageStatus");
    await refund();
    await rejects(refund(), "InvalidPackageStatus");
    await rejects(submit(), "InvalidPackageStatus");
    await rejects(confirm(), "InvalidPackageStatus");
    await rejects(dispute(), "InvalidPackageStatus");
    await rejects(manager.resolveDispute(order, lesson, true), "InvalidPackageStatus");
    for (const actor of [teacher, student, otherStudent]) {
      await rejects(manager.connect(actor).reviewRefund(order, true), "Unauthorized");
      await rejects(manager.connect(actor).reviewRefund(order, false), "Unauthorized");
    }
    await checkPackage(10n, 0n, RefundPending);
  });

  it("approves the entire unused balance once and permanently closes the order", async function () {
    await register();
    await submit();
    await confirm();
    await refund();
    await expect(manager.reviewRefund(order, true)).to.emit(manager, "RefundReviewed")
      .withArgs(order, true, 9n, 9n * price);
    await checkPackage(0n, 0n, Closed, 9n);
    expect(await manager.isLessonConsumed(order, lesson)).to.equal(true);
    await rejects(manager.reviewRefund(order, true), "InvalidPackageStatus");
    await rejects(manager.reviewRefund(order, false), "InvalidPackageStatus");
    await rejects(refund(), "InvalidPackageStatus");
    await rejects(submit("late"), "InvalidPackageStatus");
    await rejects(register(), "PackageAlreadyRegistered");
    expect(await ethers.provider.getBalance(await manager.getAddress())).to.equal(0n);
  });

  it("restores the original balance on rejection and prices a later request from actual usage", async function () {
    await register(3n);
    await refund();
    await expect(manager.reviewRefund(order, false)).to.emit(manager, "RefundReviewed")
      .withArgs(order, false, 3n, 3n * price);
    await checkPackage(3n, 0n);
    await rejects(manager.reviewRefund(order, false), "InvalidPackageStatus");
    await submit();
    await confirm();
    await expect(refund()).to.emit(manager, "RefundRequested").withArgs(order, 2n, 2n * price);
    await manager.reviewRefund(order, true);
    await checkPackage(0n, 0n, Closed, 2n);
  });

  it("isolates identical lesson IDs, roles, balance and refunds across orders", async function () {
    const other = "other";
    await register(1n);
    await manager.registerPackage(other, otherStudent.address, otherTeacher.address, 4, 125n);
    await submit();
    await manager.connect(otherTeacher).submitLesson(other, lesson);
    await confirm();
    await manager.connect(otherStudent).disputeLesson(other, lesson);
    await manager.resolveDispute(other, lesson, false);
    await manager.connect(otherStudent).requestRefund(other);
    await manager.reviewRefund(other, true);
    expect(await manager.getLessonStatus(other, lesson)).to.equal(status.Cancelled);
    expect((await manager.getPackage(other)).refundedCents).to.equal(500n);
    expect(await manager.getLessonStatus(order, lesson)).to.equal(status.Consumed);
    await checkPackage(0n, 0n);
  });
});
