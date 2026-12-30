// 每个对比窗格挂载时登记一个函数，用于查询源码行在视口中的坐标。
export const comparisonLineReaders = new WeakMap();
