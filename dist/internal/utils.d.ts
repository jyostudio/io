/**
 * 将已释放实例的成员替换为抛错访问器，阻止释放后继续调用方法或读写属性。
 * 遍历实例直接原型上的自有属性名，跳过构造器；将方法替换为抛出错误的函数，
 * 其他属性改为读写时抛错的访问器。单个属性定义失败会被忽略，不影响其余成员。
 * 该操作只处理当前实例，不修改原型本身，也不负责归还底层缓冲区、文件句柄或内存映射等资源。
 * @param inst 要标记为已释放的实例对象。
 */
export declare function setDisposeStatus(inst: any): void;
/**
 * 将类上由重载工厂生成、名称以 `Overload` 结尾的静态字段改为不可枚举，
 * 避免在枚举或序列化类成员时暴露内部重载派发器。只调整属性描述符，不改变派发行为。
 * @param ctor 要隐藏内部重载字段的目标类构造器。
 */
export declare function hideStaticOverloads(ctor: Function): void;
//# sourceMappingURL=utils.d.ts.map