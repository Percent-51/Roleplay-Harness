import { lookupPublicMaterials } from '../public-material-lookup.mjs';

/** 工具只读这个已声明公开目录；不接受模型指定身份、角色或资源路径。 */
export function execute(args, resources) {
  return lookupPublicMaterials(resources.readPackage('public-materials.json'), args);
}
