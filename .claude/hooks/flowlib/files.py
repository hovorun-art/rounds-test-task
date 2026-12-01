"""Reading files without leaving them open. Both raise OSError when the file cannot be read."""


def read_text(path):
    with open(path, encoding='utf-8') as handle:
        return handle.read()


def read_bytes(path):
    with open(path, 'rb') as handle:
        return handle.read()
