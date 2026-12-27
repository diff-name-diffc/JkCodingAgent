"""提取有界异常原因链，避免把超长第三方堆栈写入协议响应。"""


def exception_diagnostic(error, limit=4000):
    chain = []
    seen = set()
    current = error
    while current is not None and id(current) not in seen and len(seen) < 4:
        seen.add(id(current))
        details = " ".join(str(current).split())[:1500]
        item = (
            f"{type(current).__name__}: {details}"
            if details
            else type(current).__name__
        )
        if not chain or chain[-1] != item:
            chain.append(item)
        cause = current.__cause__ or (
            None if current.__suppress_context__ else current.__context__
        )
        current = cause
    message = "；原因：".join(chain) or type(error).__name__
    return message if len(message) <= limit else message[: limit - 1] + "…"
