// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract CoursePackageManager {
    enum PackageStatus { Active, RefundPending, Closed }
    enum LessonStatus { None, Submitted, Disputed, Consumed, Cancelled }

    struct CoursePackage {
        address student;
        address teacher;
        uint256 totalLessons;
        // Includes reserved lessons until confirmation or a decision to charge.
        uint256 remainingLessons;
        uint256 reservedLessons;
        uint256 unitPriceCents;
        PackageStatus status;
        uint256 refundedLessons;
        uint256 refundedCents;
    }

    error Unauthorized();
    error EmptyOrderId();
    error EmptyLessonId();
    error ZeroAddress();
    error InvalidTotalLessons();
    error InvalidPrice();
    error PackageAlreadyRegistered();
    error PackageNotFound();
    error InvalidPackageStatus();
    error InvalidLessonStatus();
    error NoRemainingLessons();
    error LessonsReserved();

    event PackageRegistered(
        string orderId,
        address indexed student,
        address indexed teacher,
        uint256 totalLessons,
        uint256 unitPriceCents
    );
    event LessonSubmitted(string orderId, string lessonId);
    event LessonDisputed(string orderId, string lessonId);
    event LessonConsumed(string orderId, string lessonId, uint256 remainingLessons);
    event DisputeResolved(string orderId, string lessonId, bool charge);
    event RefundRequested(string orderId, uint256 lessons, uint256 amountCents);
    event RefundReviewed(string orderId, bool approved, uint256 lessons, uint256 amountCents);

    address public immutable admin;
    mapping(string orderId => CoursePackage) private packages;
    mapping(string orderId => mapping(string lessonId => LessonStatus)) private lessons;

    constructor() {
        admin = msg.sender;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert Unauthorized();
        _;
    }

    function registerPackage(
        string calldata orderId,
        address student,
        address teacher,
        uint256 totalLessons,
        uint256 unitPriceCents
    ) external onlyAdmin {
        if (bytes(orderId).length == 0) revert EmptyOrderId();
        if (student == address(0) || teacher == address(0)) revert ZeroAddress();
        if (totalLessons == 0) revert InvalidTotalLessons();
        if (unitPriceCents == 0 || unitPriceCents > type(uint256).max / totalLessons) revert InvalidPrice();
        CoursePackage storage p = packages[orderId];
        if (p.student != address(0)) revert PackageAlreadyRegistered();

        p.student = student;
        p.teacher = teacher;
        p.totalLessons = totalLessons;
        p.remainingLessons = totalLessons;
        p.unitPriceCents = unitPriceCents;
        emit PackageRegistered(orderId, student, teacher, totalLessons, unitPriceCents);
    }

    function submitLesson(string calldata orderId, string calldata lessonId) external {
        CoursePackage storage p = requireActivePackage(orderId);
        if (msg.sender != p.teacher) revert Unauthorized();
        requireLessonStatus(orderId, lessonId, LessonStatus.None);
        if (p.remainingLessons == p.reservedLessons) revert NoRemainingLessons();

        lessons[orderId][lessonId] = LessonStatus.Submitted;
        p.reservedLessons++;
        emit LessonSubmitted(orderId, lessonId);
    }

    function confirmLesson(string calldata orderId, string calldata lessonId) external {
        CoursePackage storage p = requireActivePackage(orderId);
        if (msg.sender != p.student) revert Unauthorized();
        requireLessonStatus(orderId, lessonId, LessonStatus.Submitted);
        consumeReservedLesson(p, orderId, lessonId);
    }

    function disputeLesson(string calldata orderId, string calldata lessonId) external {
        CoursePackage storage p = requireActivePackage(orderId);
        if (msg.sender != p.student) revert Unauthorized();
        requireLessonStatus(orderId, lessonId, LessonStatus.Submitted);

        lessons[orderId][lessonId] = LessonStatus.Disputed;
        emit LessonDisputed(orderId, lessonId);
    }

    function resolveDispute(string calldata orderId, string calldata lessonId, bool charge) external onlyAdmin {
        CoursePackage storage p = requireActivePackage(orderId);
        requireLessonStatus(orderId, lessonId, LessonStatus.Disputed);
        if (charge) {
            consumeReservedLesson(p, orderId, lessonId);
        } else {
            lessons[orderId][lessonId] = LessonStatus.Cancelled;
            p.reservedLessons--;
        }
        emit DisputeResolved(orderId, lessonId, charge);
    }

    function requestRefund(string calldata orderId) external {
        CoursePackage storage p = requireActivePackage(orderId);
        if (msg.sender != p.student) revert Unauthorized();
        if (p.reservedLessons != 0) revert LessonsReserved();
        if (p.remainingLessons == 0) revert NoRemainingLessons();

        p.status = PackageStatus.RefundPending;
        emit RefundRequested(orderId, p.remainingLessons, p.remainingLessons * p.unitPriceCents);
    }

    function reviewRefund(string calldata orderId, bool approve) external onlyAdmin {
        CoursePackage storage p = requirePackage(orderId);
        if (p.status != PackageStatus.RefundPending) revert InvalidPackageStatus();
        uint256 remaining = p.remainingLessons;
        uint256 amount = remaining * p.unitPriceCents;
        if (approve) {
            p.status = PackageStatus.Closed;
            p.refundedLessons = remaining;
            p.refundedCents = amount;
            p.remainingLessons = 0;
        } else {
            p.status = PackageStatus.Active;
        }
        emit RefundReviewed(orderId, approve, remaining, amount);
    }

    function getPackage(string calldata orderId) external view returns (CoursePackage memory) {
        return requirePackage(orderId);
    }

    function getLessonStatus(string calldata orderId, string calldata lessonId) public view returns (LessonStatus) {
        requirePackage(orderId);
        if (bytes(lessonId).length == 0) revert EmptyLessonId();
        return lessons[orderId][lessonId];
    }

    function isLessonConsumed(string calldata orderId, string calldata lessonId) external view returns (bool) {
        return getLessonStatus(orderId, lessonId) == LessonStatus.Consumed;
    }

    function consumeReservedLesson(
        CoursePackage storage p,
        string calldata orderId,
        string calldata lessonId
    ) private {
        lessons[orderId][lessonId] = LessonStatus.Consumed;
        p.reservedLessons--;
        p.remainingLessons--;
        emit LessonConsumed(orderId, lessonId, p.remainingLessons);
    }

    function requireLessonStatus(string calldata orderId, string calldata lessonId, LessonStatus expected) private view {
        if (bytes(lessonId).length == 0) revert EmptyLessonId();
        if (lessons[orderId][lessonId] != expected) revert InvalidLessonStatus();
    }

    function requireActivePackage(string calldata orderId) private view returns (CoursePackage storage p) {
        p = requirePackage(orderId);
        if (p.status != PackageStatus.Active) revert InvalidPackageStatus();
    }

    function requirePackage(string calldata orderId) private view returns (CoursePackage storage p) {
        if (bytes(orderId).length == 0) revert EmptyOrderId();
        p = packages[orderId];
        if (p.student == address(0)) revert PackageNotFound();
    }
}
