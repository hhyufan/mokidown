/** 只依赖剪贴板接口，测试时可传入记录写入内容的对象。 */
export function createStats(clipboard) {
  return {
    /** 统计除空白外的 Unicode 码点数。 */
    count(source) {
      return Array.from(source.replace(/\s/g, '')).length;
    },
    /** 将视图或命令传来的统计结果写入剪贴板。 */
    copy(value) {
      return clipboard.writeText(String(value));
    },
  };
}
