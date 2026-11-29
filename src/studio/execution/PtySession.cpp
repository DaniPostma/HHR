#include "hhr/studio/execution/PtySession.hpp"

#include <fcntl.h>
#include <pty.h>
#include <signal.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <unistd.h>

namespace hhr::studio::execution {

PtySession::~PtySession() {
  stop();
}

bool PtySession::start(const std::string& working_dir,
                       const std::string& shell_path,
                       int cols,
                       int rows) {
  stop();

  struct winsize ws{};
  ws.ws_col = static_cast<unsigned short>(cols > 0 ? cols : 120);
  ws.ws_row = static_cast<unsigned short>(rows > 0 ? rows : 36);

  int master = -1;
  const pid_t pid = forkpty(&master, nullptr, nullptr, &ws);
  if (pid < 0) {
    return false;
  }

  if (pid == 0) {
    if (!working_dir.empty()) {
      (void)chdir(working_dir.c_str());
    }
    setenv("TERM", "xterm-256color", 1);
    const char* sh = shell_path.empty() ? "/bin/bash" : shell_path.c_str();
    execl(sh, sh, "-i", nullptr);
    _exit(127);
  }

  master_fd_ = master;
  child_pid_ = static_cast<int>(pid);
  fcntl(master_fd_, F_SETFL, O_NONBLOCK);
  scrollback_.clear();
  return true;
}

void PtySession::stop() {
  if (master_fd_ >= 0) {
    close(master_fd_);
    master_fd_ = -1;
  }
  if (child_pid_ > 0) {
    kill(child_pid_, SIGTERM);
    waitpid(child_pid_, nullptr, 0);
    child_pid_ = -1;
  }
}

bool PtySession::write_input(const std::string& data) {
  if (master_fd_ < 0 || data.empty()) {
    return false;
  }
  const ssize_t n = write(master_fd_, data.data(), data.size());
  return n == static_cast<ssize_t>(data.size());
}

void PtySession::resize(int cols, int rows) {
  if (master_fd_ < 0) {
    return;
  }
  struct winsize ws{};
  ws.ws_col = static_cast<unsigned short>(cols > 0 ? cols : 120);
  ws.ws_row = static_cast<unsigned short>(rows > 0 ? rows : 36);
  ioctl(master_fd_, TIOCSWINSZ, &ws);
}

std::size_t PtySession::poll_output(Vt100Parser* parser) {
  if (master_fd_ < 0) {
    return 0;
  }
  std::size_t total = 0;
  char buf[4096];
  while (true) {
    const ssize_t n = read(master_fd_, buf, sizeof(buf));
    if (n <= 0) {
      break;
    }
    std::string chunk(buf, static_cast<std::size_t>(n));
    scrollback_ += chunk;
    if (scrollback_.size() > 262144) {
      scrollback_.erase(0, scrollback_.size() - 262144);
    }
    if (parser) {
      parser->feed(chunk);
    }
    total += static_cast<std::size_t>(n);
  }
  return total;
}

}  // namespace hhr::studio::execution
