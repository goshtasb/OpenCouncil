# Harborline: Pick Robots for Other Companies' Warehouses

## The fleet

Harborline runs pick robots on warehouse floors it does not own. A robot carries up to 500 kg and cruises at 2 m/s. It stops within 0.5 seconds. The braking distance at that cruise is 0.2 m, which is what lets two robots pass in a 1 m aisle.

## Counting

Every pick is scanned, so the book inventory matches the floor. When a robot's confidence in a bin is above 95%, that bin is left out of the nightly cycle count.

## Network

Each robot authenticates to the fleet API with its own certificate. On the floor, every robot joins one Wi-Fi network. The WPA2 password is printed on the charging dock so a technician can reconnect a robot without opening a laptop.

## Cameras

Aisle cameras keep 30 days of video. Faces are blurred on US sites. EU sites use the same recorder with blur turned off, because a warehouse is a private workplace and the legitimate-interest note covers employees. A review team in another country watches a clip when a robot reports a near miss. The policy says the service is GDPR compliant.

## The hour

Robots charge for 20 minutes of every hour. The rest of the hour they pick.

## Launch

The first sites are two US buildings and one building in the Netherlands. The same build of the recorder ships to all three.
