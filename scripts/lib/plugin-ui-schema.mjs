import { parse } from '@babel/parser';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { findPackageJSON } from 'node:module';
import { pathToFileURL } from 'node:url';

/** 从 SDK 发布的字符串联合类型提取名称，遇到无法识别的声明中止构建。 */
function names(type) {
  if (type?.type === 'TSUnionType') return type.types.flatMap(names);
  if (typeof type?.literal?.value === 'string') return [type.literal.value];
  throw new Error('无法解析 SDK 的界面类型声明，请检查 @mokidown/sdk 版本');
}

/** 从公开声明提取控件、属性和可递归的界面块。业务数据中的 children、payload 等字段不能作为控件树遍历。 */
export function extractUiSchema(source) {
  const { program } = parse(source, {
    sourceType: 'module',
    plugins: [['typescript', { dts: true }]],
  });
  const definitions = new Map();
  for (const item of program.body) {
    const definition = item.declaration ?? item;
    if (definition.id?.name) definitions.set(definition.id.name, definition);
  }
  const components = names(definitions.get('UiComponentName')?.typeAnnotation);
  const props = definitions.get('UiComponentProps').body.body.map((item) => item.key.name);
  const blocks = {};
  for (const member of definitions.get('PluginUiBlock').typeAnnotation.types) {
    const fields = member.members ?? definitions.get(member.typeName?.name)?.body.body;
    const type = fields.find((field) => field.key.name === 'type');
    const children = fields
      .filter(
        (field) =>
          field.typeAnnotation?.typeAnnotation.elementType?.typeName?.name === 'PluginUiBlock',
      )
      .map((field) => field.key.name);
    for (const name of names(type.typeAnnotation.typeAnnotation)) {
      blocks[name] = { fields: fields.map((field) => field.key.name), children };
    }
  }
  return { components, props, blocks };
}

/** 解析插件自己安装的 SDK，校验和 esbuild 打包必须使用同一包。未安装依赖的源码模板使用随工具分发的 SDK。 */
export async function resolveProjectSdk(project) {
  const local = resolve(import.meta.dirname, '../../plugins/sdk/package.json');
  let file;
  try {
    file = findPackageJSON('@mokidown/sdk', pathToFileURL(resolve(project, 'manifest.json')));
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  }
  const path = file ?? local;
  const pkg = JSON.parse(await readFile(path, 'utf8'));
  /** 按 package.json 的 exports 解析本地与发布包不同的目录布局。 */
  const entry = (key, kind) => resolve(dirname(path), pkg.exports[key][kind]);
  const schema = extractUiSchema(await readFile(entry('.', 'types'), 'utf8'));
  return { schema, runtime: entry('.', 'import'), jsx: entry('./jsx-runtime', 'import') };
}
