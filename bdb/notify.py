"""Windows notifications without extra packages: a small icon beside the clock that can show them."""
import ctypes
import os
import threading
import winsound
from ctypes import wintypes as W

user, shell, kernel = (ctypes.WinDLL(n, use_last_error=True) for n in ("user32", "shell32", "kernel32"))
LRESULT = ctypes.c_ssize_t
PROC = ctypes.WINFUNCTYPE(LRESULT, W.HWND, W.UINT, W.WPARAM, W.LPARAM)
ICON, CLOSE, CLICKED, LEFT_UP = 0x8001, 0x10, 0x405, 0x202   # our own message, WM_CLOSE, a click on the notification, one on the icon


class CLASS(ctypes.Structure):
    _fields_ = [("style", W.UINT), ("proc", PROC), ("extra", ctypes.c_int), ("more", ctypes.c_int), ("inst", W.HINSTANCE), ("icon", W.HICON),
                ("cursor", W.HANDLE), ("brush", W.HBRUSH), ("menu", W.LPCWSTR), ("name", W.LPCWSTR)]


class DATA(ctypes.Structure):
    _fields_ = [("size", W.DWORD), ("hwnd", W.HWND), ("id", W.UINT), ("flags", W.UINT), ("message", W.UINT), ("icon", W.HICON), ("tip", W.WCHAR * 128),
                ("state", W.DWORD), ("mask", W.DWORD), ("info", W.WCHAR * 256), ("version", W.UINT), ("title", W.WCHAR * 64), ("look", W.DWORD),
                ("guid", ctypes.c_byte * 16), ("big", W.HICON)]


user.DefWindowProcW.argtypes, user.DefWindowProcW.restype = (W.HWND, W.UINT, W.WPARAM, W.LPARAM), LRESULT
user.CreateWindowExW.argtypes, user.CreateWindowExW.restype = (W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD) + (ctypes.c_int,) * 4 + (W.HWND, W.HMENU, W.HINSTANCE, W.LPVOID), W.HWND
user.LoadIconW.argtypes, user.LoadIconW.restype = (W.HINSTANCE, W.LPVOID), W.HICON
user.PostMessageW.argtypes = (W.HWND, W.UINT, W.WPARAM, W.LPARAM)
user.FindWindowW.restype = W.HWND
user.ShowWindow.argtypes = (W.HWND, ctypes.c_int)
user.GetWindowThreadProcessId.argtypes = (W.HWND, ctypes.POINTER(W.DWORD))
user.IsIconic.argtypes = user.SetForegroundWindow.argtypes = user.DestroyWindow.argtypes = (W.HWND,)
kernel.GetModuleHandleW.restype = W.HMODULE
shell.Shell_NotifyIconW.argtypes = (W.DWORD, ctypes.POINTER(DATA))


def cut(text, n):
    return text if len(text) < n else text[:n - 2].rstrip() + "…"


def to_front(title):
    """Bring this app's own window forward."""
    hwnd, pid = user.FindWindowW(None, title), W.DWORD()
    user.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if hwnd and pid.value == os.getpid():
        if user.IsIconic(hwnd):
            user.ShowWindow(hwnd, 9)
        user.SetForegroundWindow(hwnd)


class Notifier:
    def __init__(self, name, clicked):
        self.name, self.clicked = name, clicked
        self._hwnd = None
        self._lock = threading.Lock()

    def show(self, title, text, urgent=False, sound=False):
        """Returns False when Windows refuses. The notification itself is silent: the sound is played here, so it is also heard over a game."""
        with self._lock:
            if not self._hwnd:
                up = threading.Event()
                threading.Thread(target=self._run, args=(up,), daemon=True).start()
                up.wait(5)
            if not self._hwnd:
                return False
            d = self._data(0x10)
            d.title, d.info, d.look = cut(title, 64), cut(text, 256), (2 if urgent else 1) | 0x10
            ok = bool(shell.Shell_NotifyIconW(1, ctypes.byref(d)))
        if sound:
            winsound.PlaySound("SystemExclamation", winsound.SND_ALIAS | winsound.SND_ASYNC)
        return ok

    def close(self):
        if self._hwnd:
            user.PostMessageW(self._hwnd, CLOSE, 0, 0)

    def _data(self, flags):
        d = DATA(size=ctypes.sizeof(DATA), hwnd=self._hwnd, id=1, flags=flags, message=ICON)
        d.tip = self.name
        return d

    def _run(self, up):
        def proc(hwnd, msg, wp, lp):
            if msg == ICON and lp & 0xffff in (CLICKED, LEFT_UP):
                threading.Thread(target=self.clicked, daemon=True).start()
            elif msg == CLOSE:
                shell.Shell_NotifyIconW(2, ctypes.byref(self._data(0)))
                self._hwnd = None
                user.DestroyWindow(hwnd)
                user.PostQuitMessage(0)
            else:
                return user.DefWindowProcW(hwnd, msg, wp, lp)
            return 0
        self._proc = PROC(proc)   # kept, or it would be thrown away while Windows still calls it
        inst = kernel.GetModuleHandleW(None)
        c = CLASS(proc=self._proc, inst=inst, name="CalradiaCompanionNotify")
        user.RegisterClassW(ctypes.byref(c))
        self._hwnd = user.CreateWindowExW(0, c.name, self.name, 0, 0, 0, 0, 0, None, None, inst, None)
        if self._hwnd:
            d = self._data(7)
            d.icon = user.LoadIconW(kernel.GetModuleHandleW(None), 32512) or user.LoadIconW(None, 32512)      # the .exe's own, when it has one
            if not shell.Shell_NotifyIconW(0, ctypes.byref(d)):
                user.DestroyWindow(self._hwnd)
                self._hwnd = None
        up.set()
        m = W.MSG()
        while self._hwnd and user.GetMessageW(ctypes.byref(m), None, 0, 0) > 0:
            user.DispatchMessageW(ctypes.byref(m))
