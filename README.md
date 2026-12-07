# 在线课程课时登记与核销系统

青豆智能合约课程作业，选题为“课程预付费与服务保障”。管理员登记已确认的模拟订单，指定教师每次核销一节，学员可以核对余额和每节课的记录。

## 本地运行

使用 Node.js 22 和 npm。在项目根目录打开终端，依次执行：

```sh
npm ci
npm test
npm run demo
```

首次安装依赖需要联网。项目使用随依赖安装的 Solidity 0.8.28 编译器。测试和演示会自动编译合约，各自在新的 Hardhat 本地网络运行。运行结束后，该次网络的数据会释放。

演示中，管理员登记 10 课时，教师依次核销 L01、L02、L03。学员看到剩余课时从 9 变为 8，再变为 7。教师再次提交 L03 后，合约拒绝扣课，学员复查余额仍为 7。

## 业务规则

- 每个订单只登记一次，课时总数必须为正数。登记时绑定一名学员和一名教师。
- 只有该订单指定的教师可以核销。每次扣一节，余额为零时拒绝继续扣课。
- 线下排课系统为每次授课提供固定编号。同一个订单内，一节课只能核销一次。不同订单分别记账。
- 订单号和课程编号按原值匹配，区分大小写。确认收款、确认实际上课以及分配正确的编号由链下平台负责。
- 查询接口公开。演示使用虚构编号和本地测试账户，不要将姓名、联系方式等个人信息写入编号。

## 主要文件

| 文件 | 用途 |
| --- | --- |
| [CoursePackageManager.sol](contracts/CoursePackageManager.sol) | 登记、核销、查询和交易事件 |
| [CoursePackageManager.js](test/CoursePackageManager.js) | 正常流程、账户权限和异常情况的自动化测试 |
| [demo.js](scripts/demo.js) | 部署合约，并以管理员、教师和学员身份演示 |
| [作业报告](docs/course-package-report.pdf) | 业务设计、实现说明、验证结果及完整合约代码 |
| [报告源文件](docs/course-package-report.tex) | 填写组员姓名、学号和实际分工后，可重新生成 PDF |

## 填写分工并生成报告

在报告源文件的“小组分工”表中填入实际信息，删除多余的成员行。在安装了 XeLaTeX 和 ctex 的环境中，从项目根目录运行：

```sh
xelatex -interaction=nonstopmode -halt-on-error -output-directory=docs docs/course-package-report.tex
```

生成的文件是 `docs/course-package-report.pdf`。报告末尾会自动附上当前版本的完整合约。
