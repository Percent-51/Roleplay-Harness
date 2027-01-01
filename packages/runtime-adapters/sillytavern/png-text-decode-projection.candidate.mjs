/** Pure projection of the pinned png-chunk-text decoder. Native ST read/write
 * and PNG CRC verification remain their original owners. No installation. */
export function projectSt119PngTextDecodeCandidate(source) {
  const expected = `module.exports = decode

function decode (data) {
  if (data.data && data.name) {
    data = data.data
  }

  var naming = true
  var text = ''
  var name = ''

  for (var i = 0; i < data.length; i++) {
    var code = data[i]

    if (naming) {
      if (code) {
        name += String.fromCharCode(code)
      } else {
        naming = false
      }
    } else {
      if (code) {
        text += String.fromCharCode(code)
      } else {
        throw new Error('Invalid NULL character found. 0x00 character is not permitted in tEXt content')
      }
    }
  }

  return {
    keyword: name,
    text: text
  }
}
`;
  if (typeof source !== 'string' || source !== expected)
    throw Object.assign(new Error('Fixed ST 1.19.0 png-chunk-text decoder source differs'), { code: 'ST_PNG_TEXT_SOURCE_DRIFT' });
  return source.replace("  var name = ''\n", "  var name = ''\n  var textBlocks = [], nameCodes = [], textCodes = []\n")
    .replace('        name += String.fromCharCode(code)', '        nameCodes.push(code)\n        if (nameCodes.length === 8192) { name += String.fromCharCode(...nameCodes); nameCodes.length = 0 }')
    .replace('        text += String.fromCharCode(code)', '        textCodes.push(code)\n        if (textCodes.length === 8192) { textBlocks.push(String.fromCharCode(...textCodes)); textCodes.length = 0 }')
    .replace('  return {', "  name += String.fromCharCode(...nameCodes)\n  textBlocks.push(String.fromCharCode(...textCodes))\n  text = textBlocks.join('')\n\n  return {");
}
