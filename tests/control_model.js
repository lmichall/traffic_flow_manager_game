// Загружаем ту же модель, что и браузер, с контрольными настройками.
// Отдельная функция нужна, чтобы не менять кэш модулей и настройки игрока.
// Модель вычисляет шаг и геометрию один раз при загрузке.
const file=require("node:path").resolve(__dirname,"../traffic.js");
const source=require("node:fs").readFileSync(file,"utf8");
const load=require("node:vm").compileFunction(source+"\nreturn Traffic;",["settings","module"],{filename:file});
function controlModel(overrides={}) {
  return load(structuredClone({...require("./control_settings"),...overrides}),undefined);
}
module.exports=controlModel();
module.exports.controlModel=controlModel;
