///|
fn result(
  a : String,
  b : String,
  mode~ : String = "request",
  route~ : String = "",
) -> Map[String, Json] raise {
  let raw = compare(a, b, mode, route, "post", "200")
  guard @json.parse(raw) is Object(m) else { fail(raw) }
  m
}

///|
fn expect_break(
  a : String,
  b : String,
  example : String,
  path : String,
  rule : String,
  mode~ : String = "request",
) -> Unit raise {
  let report = result(a, b, mode~)
  assert_true(report["status"] == Json::string("breaking"))
  assert_true(report["pointer"] == Json::string(path))
  assert_true(report["rule"] == Json::string(rule))
  assert_true(report["witness"] == @json.parse(example))
  assert_true(
    report["checks"] == @json.parse("{\"source\":true,\"target\":false}"),
  )
}

///|
fn expect_status(
  a : String,
  b : String,
  expected : String,
  mode~ : String = "request",
) -> Unit raise {
  let report = result(a, b, mode~)
  assert_true(report["status"] == Json::string(expected))
  assert_false(report.contains("witness"))
}

///|
test "required request vs covariant response" {
  let a =
    #|{"type":"object","properties":{"code":{"type":"string"}}}
  let b =
    #|{"type":"object","properties":{"code":{"type":"string"}},"required":["code"]}
  expect_break(a, b, "{}", "/code", "required")
  expect_status(a, b, "compatible", mode="response")
  expect_break(b, a, "{}", "/code", "required", mode="response")
}

///|
test "response gains an enum case" {
  let a =
    #|{"type":"string","enum":["paid"]}
  let b =
    #|{"type":"string","enum":["paid","refunded"]}
  expect_status(a, b, "compatible")
  expect_break(a, b, "\"refunded\"", "", "enum", mode="response")
}

///|
test "nested array witness retains required siblings only" {
  let a =
    #|{"type":"object","properties":{"items":{"type":"array","items":{"type":"integer"}},"count":{"type":"integer","minimum":1},"extra":{"type":"string"}},"required":["count"]}
  let b =
    #|{"type":"object","properties":{"items":{"type":"array","items":{"type":"integer","minimum":1}}}}
  expect_break(a, b, "{\"count\":1,\"items\":[0]}", "/items/0", "minimum")
}

///|
test "closed schema forbids a previously implicit property" {
  let a =
    #|{"type":"object"}
  let b =
    #|{"type":"object","additionalProperties":false}
  expect_break(a, b, "{\"x\":0}", "/x", "additionalProperties")
  expect_status(b, a, "compatible")
}

///|
test "opening a constrained field can harm old clients" {
  let a =
    #|{"type":"object","properties":{"a/b~c":{"type":"string"}}}
  let b =
    #|{"type":"object"}
  expect_break(a, b, "{\"a/b~c\":0}", "/a~1b~0c", "type", mode="response")
}

///|
test "adding optional fields to a closed source is safe on requests" {
  let a =
    #|{"type":"object","additionalProperties":false}
  let b =
    #|{"type":"object","additionalProperties":false,"properties":{"x":{"type":"number"}}}
  expect_status(a, b, "compatible")
  expect_break(a, b, "{\"x\":0}", "/x", "additionalProperties", mode="response")
}

///|
test "integer and number intersections include fractions" {
  let whole =
    #|{"type":"integer"}
  let numbers =
    #|{"type":"number"}
  let singleton =
    #|{"type":"number","minimum":4,"maximum":4}
  expect_break(numbers, whole, "0.5", "", "type")
  expect_status(whole, numbers, "compatible")
  expect_status(singleton, whole, "compatible")
}

///|
test "negative and positive ranges" {
  let a =
    #|{"type":"integer","minimum":-100,"maximum":10}
  let b =
    #|{"type":"integer","minimum":-30,"maximum":10}
  let c =
    #|{"type":"integer","maximum":7}
  expect_break(a, b, "-31", "", "minimum")
  expect_break(a, c, "8", "", "maximum")
}

///|
test "an enum can exhaust an integer interval" {
  let a =
    #|{"type":"integer","minimum":3,"maximum":4}
  let b =
    #|{"enum":[3,4]}
  let c =
    #|{"enum":[3]}
  expect_status(a, b, "compatible")
  expect_break(a, c, "4", "", "enum")
}

///|
test "string enumeration includes empty and non-empty" {
  let a =
    #|{"type":"string","maxLength":0}
  let b =
    #|{"enum":[""]}
  let c =
    #|{"type":"string","minLength":1}
  expect_status(a, b, "compatible")
  expect_break(a, c, "\"\"", "", "minLength")
  expect_break(c, b, "\"a\"", "", "enum")
}

///|
test "unicode length counts scalar values" {
  let a =
    #|{"const":"🌙"}
  let b =
    #|{"type":"string","maxLength":1}
  let c =
    #|{"type":"string","maxLength":0}
  expect_status(a, b, "compatible")
  expect_break(a, c, "\"🌙\"", "", "maxLength")
}

///|
test "array boundaries with unreachable items" {
  let a =
    #|{"type":"array","items":{"type":"integer"},"maxItems":0}
  let b =
    #|{"type":"array","items":{"type":"string"}}
  let c =
    #|{"type":"array","minItems":1}
  expect_status(a, b, "compatible")
  expect_break(a, c, "[]", "", "minItems")
  expect_break(b, a, "[\"\"]", "", "maxItems")
}

///|
test "null is a witness, distinct from no witness" {
  expect_break(
    "{\"type\":\"null\"}", "{\"type\":\"string\"}", "null", "", "type",
  )
  expect_status("true", "{}", "compatible")
}

///|
test "finite booleans and const" {
  let a =
    #|{"type":"boolean"}
  let b =
    #|{"const":true}
  expect_break(a, b, "false", "", "const")
  expect_status(b, a, "compatible")
}

///|
test "unions and regular expressions must never go green" {
  for
    doc in [
      "{\"oneOf\":[{}]}", "{\"type\":[\"null\",\"string\"]}", "{\"type\":\"string\",\"pattern\":\"a\"}",
      "{\"type\":\"number\",\"minimum\":0.5}", "false",
    ] {
    expect_status(doc, doc, "unknown")
  }
}

///|
test "unreachable unsupported keywords still fail closed" {
  let a =
    #|{"type":"object","properties":{"optional":{"anyOf":[true]}}}
  expect_status(a, "{}", "unknown")
}

///|
test "invalid JSON and duplicates" {
  expect_status("{", "{}", "invalid")
  expect_status("{\"type\":\"null\",\"type\":\"integer\"}", "{}", "invalid")
  expect_status("{\"type\":\"array\",\"minItems\":-1}", "{}", "invalid")
}

///|
test "ref resolves only within approved schema dictionaries" {
  let a =
    #|{"$defs":{"n":{"type":"integer"}},"$ref":"#/$defs/n"}
  let b =
    #|{"type":"integer","minimum":2}
  expect_break(a, b, "0", "", "minimum")
  expect_status("{\"$ref\":\"https://example.org/n\"}", b, "unknown")
}

///|
test "cyclic reference and amplification limits" {
  let a =
    #|{"$defs":{"a":{"$ref":"#/$defs/a"}},"$ref":"#/$defs/a"}
  let b =
    #|{"type":"array","minItems":32,"items":{"type":"array","minItems":32}}
  expect_status(a, "{}", "unknown")
  expect_status(b, "{}", "unknown")
}

///|
test "OpenAPI selection resolves components per document" {
  let a =
    #|{"openapi":"3.1.0","paths":{"/v1":{"post":{"requestBody":{"content":{"application/json":{"schema":{"$ref":"#/components/schemas/X"}}}}}}},"components":{"schemas":{"X":{"type":"integer"}}}}
  let b =
    #|{"openapi":"3.1.0","paths":{"/v1":{"post":{"requestBody":{"content":{"application/json":{"schema":{"type":"integer","minimum":1}}}}}}}}
  let report = result(a, b, route="/v1")
  assert_true(report["witness"] == @json.to_json(0))
  let missing = result(a, b, route="/missing")
  assert_true(missing["status"] == Json::string("unknown"))
  expect_status(a, b, "unknown")
}

///|
test "boolean and null type errors keep the original keyword" {
  expect_break(
    "{\"type\":\"null\"}", "{\"type\":\"boolean\"}", "null", "", "type",
  )
  expect_break("{\"type\":\"integer\"}", "{\"type\":\"null\"}", "0", "", "type")
}

///|
test "a required key without a property still consumes the shape budget" {
  let fields = Array::makei(513, fn(i) { Json::string("k" + i.to_string()) })
  let schema : Json = { "type": "object", "required": Json::array(fields) }
  expect_status(schema.stringify(), "true", "unknown")
}

///|
test "no precision loss for decimal boundaries" {
  let a =
    #|{"type":"number","maximum":1.00000000000000001}
  let b =
    #|{"type":"integer","minimum":9007199254740993}
  expect_status(a, "true", "unknown")
  expect_status(b, "true", "unknown")
}

///|
test "annotation-only changes preserve the contract" {
  let a =
    #|{"type":"string","title":"商品名","description":"显示值"}
  let b =
    #|{"type":"string","default":"a","examples":["b"]}
  expect_status(a, b, "compatible")
  expect_status(b, a, "compatible")
}
