// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract CoursePackageManager {
    struct CoursePackage {
        address student;
        address teacher;
        uint256 totalLessons;
        uint256 remainingLessons;
    }

    error Unauthorized();
    error EmptyOrderId();
    error EmptyLessonId();
    error ZeroAddress();
    error InvalidTotalLessons();
    error PackageAlreadyRegistered();
    error PackageNotFound();
    error LessonAlreadyConsumed();
    error NoRemainingLessons();

    event PackageRegistered(
        string orderId,
        address indexed student,
        address indexed teacher,
        uint256 totalLessons
    );
    event LessonConsumed(string orderId, string lessonId, uint256 remainingLessons);

    address public immutable admin;
    mapping(string orderId => CoursePackage) private packages;
    mapping(string orderId => mapping(string lessonId => bool)) private consumedLessons;

    constructor() {
        admin = msg.sender;
    }

    function registerPackage(
        string calldata orderId,
        address student,
        address teacher,
        uint256 totalLessons
    ) external {
        if (msg.sender != admin) revert Unauthorized();
        if (bytes(orderId).length == 0) revert EmptyOrderId();
        if (student == address(0) || teacher == address(0)) revert ZeroAddress();
        if (totalLessons == 0) revert InvalidTotalLessons();
        if (packages[orderId].student != address(0)) revert PackageAlreadyRegistered();

        packages[orderId] = CoursePackage(student, teacher, totalLessons, totalLessons);
        emit PackageRegistered(orderId, student, teacher, totalLessons);
    }

    function consumeLesson(string calldata orderId, string calldata lessonId) external {
        CoursePackage storage coursePackage = requirePackage(orderId);
        if (bytes(lessonId).length == 0) revert EmptyLessonId();
        if (msg.sender != coursePackage.teacher) revert Unauthorized();
        if (consumedLessons[orderId][lessonId]) revert LessonAlreadyConsumed();
        if (coursePackage.remainingLessons == 0) revert NoRemainingLessons();

        consumedLessons[orderId][lessonId] = true;
        coursePackage.remainingLessons -= 1;
        emit LessonConsumed(orderId, lessonId, coursePackage.remainingLessons);
    }

    function getPackage(
        string calldata orderId
    ) external view returns (
        address student,
        address teacher,
        uint256 totalLessons,
        uint256 remainingLessons
    ) {
        CoursePackage storage coursePackage = requirePackage(orderId);
        return (
            coursePackage.student,
            coursePackage.teacher,
            coursePackage.totalLessons,
            coursePackage.remainingLessons
        );
    }

    function isLessonConsumed(
        string calldata orderId,
        string calldata lessonId
    ) external view returns (bool) {
        requirePackage(orderId);
        if (bytes(lessonId).length == 0) revert EmptyLessonId();

        return consumedLessons[orderId][lessonId];
    }

    function requirePackage(
        string calldata orderId
    ) private view returns (CoursePackage storage coursePackage) {
        if (bytes(orderId).length == 0) revert EmptyOrderId();

        coursePackage = packages[orderId];
        if (coursePackage.student == address(0)) revert PackageNotFound();
    }
}
