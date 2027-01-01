// 只统一载体读写；作品字段、JSON语义、PNG元数据及错误归原codec所有。
export function createCardContainer({ validate, json, png }) {
  return Object.freeze({
    validate,
    read(input) {
      let text, metadata = { format: 'json' };
      if (typeof input === 'string') text = input;
      else if (input instanceof Uint8Array) {
        const bytes = json.bytes(input);
        if (png?.matches(bytes)) {
          const { text: decodedText, ...details } = png.read(bytes);
          text = decodedText;
          metadata = { ...details, format: 'png' };
        } else text = json.decode(bytes);
      } else return { card: validate(input), ...metadata };
      return { card: validate(json.parse(text)), ...metadata };
    },
    write(value, options = {}) {
      const { coverPng, ...pngOptions } = options;
      const encodeJson = () => json.serialize(validate(value));
      return Object.hasOwn(options, 'coverPng') ? png.write(coverPng, encodeJson, pngOptions) : encodeJson();
    },
  });
}
