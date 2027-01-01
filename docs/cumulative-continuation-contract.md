# 以准确累计包接续原作品存档

已获准的模板、来源显示与状态能力可以合成一个后继包，并沿原SQLite continuation保留同作品实例及历史。累计不重置存档，也不能冒用仅允许两文件变动的旧报告。

新增报告`c01-approved-cumulative-candidate@1`包含准确`basePackageDigest`、`packageDigest`、完整`files`、互斥且覆盖目标集合的`changedFiles/addedFiles/preservedFiles`及`codeTrust`。main行为批准以`sourceIdentities`精确pin该报告，另明确相同父/目标digest、完整三组差额及trust。文件路径必须是包内相对路径，无重复、上溯、绝对路径或反斜杠；每行有字节数及SHA完整性身份。

接续入口仅增加对此显式报告的支持。旧assignment、narrative及state-boundary报告维持原合同。新报告不可删除原父文件、把保留文件声明成已变或把无变化文件塞入变更集；正式binding以真实祖先包和目标包逐字节验证实际差额。新增文件必须在祖先不存在。主控批准不是可绕过准确报告/loader/原候选批准的通行证。

正式采用仍须独立目标DB、源库及目标完整性、史官记忆、批准与scope一致；同一实例不能混版本写入。`verifyTargetFiles`只验证包，`materializeContinuation`才写新DB。受控故障与Mock另记，实际产品旅程由产品唯一消费者验证。累计工程绿不代表新模板语义、原卡iframe或长期游玩已通过。
