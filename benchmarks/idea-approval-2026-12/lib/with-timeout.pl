#!/usr/bin/perl
# with-timeout.pl SECONDS command...
# Starts command in its own session and, on the alarm, signals that session.
# macOS bash 3.2 prints "child setpgid (pid to pid): Operation not permitted"
# when a script uses `set -m`, because the parent setpgid loses a race after
# the child has already exec'd. This timeout does not use that bash job control.
# The session is created in the child, before exec, which macOS allows.
use strict;
use warnings;
use Errno qw(EINTR);
use POSIX qw(setsid);

my $sec = shift @ARGV;
die "usage: with-timeout.pl SECONDS command...\n" if !defined $sec || $sec !~ /^\d+$/ || !@ARGV;

my $pid = fork();
die "fork failed: $!\n" if !defined $pid;
if ($pid == 0) {
  # A new session is a new process group whose id is this pid.
  # setsid fails only when this process is already a group leader. After fork it is not.
  # If it does fail, do not exec: a later kill of this pid's group would hit the parent.
  defined setsid() or die "setsid failed: $!\n";
  exec @ARGV or die "exec failed: $!\n";
}

my $timed = 0;
$SIG{ALRM} = sub {
  $timed = 1;
  kill 'TERM', -$pid;
};
alarm $sec;
while (1) {
  my $kid = waitpid($pid, 0);
  last if $kid == $pid || $timed;
  last unless $! == EINTR;
}
my $status = $?;
alarm 0;
if ($timed) {
  select(undef, undef, undef, 0.2);
  kill 'KILL', -$pid;
  waitpid($pid, 0);
  exit 124;
}
exit 128 + ($status & 127) if $status & 127;
exit $status >> 8;
